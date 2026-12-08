import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import type { FastifyReply, FastifyRequest } from 'fastify'

import type { Config } from './config.js'
import type { AssetRow, Db } from './db.js'
import { AppError, badRequest } from './errors.js'

const run = promisify(execFile)

interface Detected {
  mime: string
  ext: string
  media: boolean
}

/** Magic-byte detection; the browser's Content-Type is only a hint. */
export function detect(buffer: Buffer, declaredMime?: string): Detected | undefined {
  if (declaredMime === 'text/plain' && buffer.length > 0 && !buffer.includes(0)) return { mime: 'text/plain', ext: 'txt', media: false }
  const starts = (...bytes: number[]): boolean => bytes.every((byte, index) => buffer[index] === byte)
  if (starts(0x89, 0x50, 0x4e, 0x47)) return { mime: 'image/png', ext: 'png', media: false }
  if (starts(0xff, 0xd8, 0xff)) return { mime: 'image/jpeg', ext: 'jpg', media: false }
  if (buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp', media: false }
  if (buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WAVE') return { mime: 'audio/wav', ext: 'wav', media: true }
  if (starts(0x1a, 0x45, 0xdf, 0xa3)) return { mime: 'video/webm', ext: 'webm', media: true }
  if (buffer.length > 12 && buffer.toString('ascii', 4, 8) === 'ftyp') {
    const brand = buffer.toString('ascii', 8, 12)
    if (brand.startsWith('M4A') || brand.startsWith('M4B')) return { mime: 'audio/mp4', ext: 'm4a', media: true }
    if (brand.startsWith('qt')) return { mime: 'video/quicktime', ext: 'mov', media: true }
    return { mime: 'video/mp4', ext: 'mp4', media: true }
  }
  if (starts(0x4f, 0x67, 0x67, 0x53)) return { mime: 'audio/ogg', ext: 'ogg', media: true }
  if (starts(0x66, 0x4c, 0x61, 0x43)) return { mime: 'audio/flac', ext: 'flac', media: true }
  if (starts(0x49, 0x44, 0x33) || starts(0xff, 0xfb) || starts(0xff, 0xf3) || starts(0xff, 0xf2)) return { mime: 'audio/mpeg', ext: 'mp3', media: true }
  return undefined
}

function safeName(raw: string, ext: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are exactly what a filename must lose
  const base = path.basename(raw).replace(/[\u0000-\u001f/:\\]/g, '_').trim()
  const withoutExt = base.replace(/\.[A-Za-z0-9]{1,5}$/, '')
  const cut = (withoutExt === '' ? 'file' : withoutExt).slice(0, 80)
  return `${cut}.${ext}`
}

export class Assets {
  readonly #config: Config
  readonly #db: Db

  constructor(config: Config, db: Db) {
    this.#config = config
    this.#db = db
  }

  #sign(id: string, exp: number): string {
    return createHmac('sha256', this.#config.signSecret).update(`${id}:${exp}`).digest('base64url').slice(0, 32)
  }

  sign(id: string, ttlMs = 3_600_000): { exp: number; sig: string } {
    const exp = Math.floor((Date.now() + ttlMs) / 1000)
    return { exp, sig: this.#sign(id, exp) }
  }

  path(id: string): string {
    const asset = this.#db.asset(id)
    if (asset === undefined) throw new AppError(404, 'not_found', '找不到这个文件')
    return asset.path
  }

  async #probe(file: string): Promise<{ width: number | null; height: number | null; duration: number | null }> {
    try {
      const { stdout } = await run(
        this.#config.ffprobe,
        ['-v', 'error', '-show_entries', 'stream=width,height:format=duration', '-of', 'json', file],
        { timeout: 10_000 }
      )
      const body = JSON.parse(stdout) as { streams?: { width?: number; height?: number }[]; format?: { duration?: string } }
      const stream = body.streams?.[0]
      const duration = Number(body.format?.duration)
      return {
        width: typeof stream?.width === 'number' ? stream.width : null,
        height: typeof stream?.height === 'number' ? stream.height : null,
        duration: Number.isFinite(duration) && duration > 0 ? duration : null
      }
    } catch {
      return { width: null, height: null, duration: null }
    }
  }

  async #poster(source: string, user: string): Promise<AssetRow | undefined> {
    const tmp = `${source}.poster.jpg`
    try {
      await run(this.#config.ffmpeg, ['-y', '-ss', '0.05', '-i', source, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '3', tmp], { timeout: 20_000 })
      const bytes = await readFile(tmp)
      const asset = await this.save({ user, buffer: bytes, filename: 'poster.jpg' })
      await rm(tmp, { force: true })
      return asset
    } catch {
      await rm(tmp, { force: true })
      return undefined
    }
  }

  async save(options: { user: string; buffer: Buffer; filename: string; declaredMime?: string }): Promise<AssetRow> {
    const detected = detect(options.buffer, options.declaredMime)
    if (detected === undefined) {
      const hint = options.declaredMime ?? '未知'
      throw badRequest(`认不出这个文件（${hint}），支持图片 PNG/JPEG/WebP、音频 MP3/WAV/M4A/OGG/FLAC、视频 MP4/WebM`)
    }
    const limit = detected.media ? this.#config.maxMediaBytes : this.#config.maxImageBytes
    if (options.buffer.length > limit) throw new AppError(422, 'invalid_params', `文件太大，上限 ${Math.round(limit / 1024 / 1024)} MB`)
    if (options.buffer.length === 0) throw badRequest('文件是空的')
    const id = `ast_${randomUUID().replaceAll('-', '')}`
    const now = new Date()
    const dir = path.join(this.#config.dataDir, 'assets', String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), id)
    try {
      await mkdir(dir, { recursive: true })
      const name = safeName(options.filename, detected.ext)
      const file = path.join(dir, name)
      await writeFile(file, options.buffer, { mode: 0o600 })
      const probe = await this.#probe(file)
      const asset: AssetRow = {
        id,
        user_id: options.user,
        path: file,
        name,
        mime: detected.mime,
        bytes: options.buffer.length,
        sha256: createHash('sha256').update(options.buffer).digest('hex'),
        width: probe.width,
        height: probe.height,
        duration_sec: probe.duration,
        poster_id: null,
        created_at: Date.now()
      }
      this.#db.insertAsset(asset)
      if (detected.mime.startsWith('video/')) {
        const poster = await this.#poster(file, options.user)
        if (poster !== undefined) {
          this.#db.raw.prepare('UPDATE assets SET poster_id = ? WHERE id = ?').run(poster.id, id)
          asset.poster_id = poster.id
        }
      }
      return asset
    } catch (error) {
      await rm(dir, { recursive: true, force: true })
      throw error
    }
  }

  async remove(asset: AssetRow): Promise<void> {
    this.#db.deleteAsset(asset.id)
    await rm(path.dirname(asset.path), { recursive: true, force: true })
  }

  url(id: string, ttlMs?: number, base = this.#config.publicBaseUrl): string {
    const { exp, sig } = this.sign(id, ttlMs)
    return `${base}/api/assets/${id}?exp=${exp}&sig=${sig}`
  }

  pathUrl(id: string, ttlMs?: number): string {
    const { exp, sig } = this.sign(id, ttlMs)
    return `/api/assets/${id}?exp=${exp}&sig=${sig}`
  }

  /** Signed query opens a file; the route has already handled header auth. */
  async send(request: FastifyRequest, reply: FastifyReply, asset: AssetRow): Promise<void> {
    const query = request.query as { exp?: string; sig?: string; download?: string } | undefined
    if (query?.exp !== undefined && query.sig !== undefined) {
      const exp = Number(query.exp)
      if (!Number.isInteger(exp) || exp * 1000 < Date.now()) throw new AppError(403, 'url_expired', '这个链接过期了，刷新页面')
      const expected = Buffer.from(this.#sign(asset.id, exp))
      const given = Buffer.from(query.sig)
      if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new AppError(403, 'bad_signature', '链接签名不对')
    }
    const info = await stat(asset.path).catch(() => undefined)
    if (info === undefined) throw new AppError(404, 'not_found', '文件已经不在了')
    const range = request.headers.range
    const disposition = query?.download === '1' ? 'attachment' : 'inline'
    reply.header('content-type', asset.mime)
    reply.header('x-content-type-options', 'nosniff')
    reply.header('accept-ranges', 'bytes')
    reply.header('cache-control', 'private, max-age=3600')
    reply.header('content-disposition', `${disposition}; filename="${asset.name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(asset.name)}`)
    if (range === undefined) {
      reply.header('content-length', info.size)
      reply.send(createReadStream(asset.path))
      return
    }
    const match = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (match === null) throw new AppError(416, 'bad_range', 'Range 写错了')
    const start = match[1] === '' ? Math.max(0, info.size - Number(match[2])) : Number(match[1])
    const end = match[1] === '' || match[2] === '' ? info.size - 1 : Math.min(Number(match[2]), info.size - 1)
    if (start > end || start >= info.size) throw new AppError(416, 'bad_range', 'Range 超出文件')
    reply.code(206)
    reply.header('content-range', `bytes ${start}-${end}/${info.size}`)
    reply.header('content-length', end - start + 1)
    reply.send(createReadStream(asset.path, { start, end }))
  }
}

export function randomAssetName(prefix: string, ext: string): string {
  return `${prefix}-${randomBytes(4).toString('hex')}.${ext}`
}

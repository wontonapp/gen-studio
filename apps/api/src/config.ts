import path from 'node:path'

export type AuthMode = 'token' | 'none'

export interface ModelSpec {
  id: string
  kind: 'image' | 'video' | 'music' | 'upscale'
  name: string
  timeoutSec: number
}

/** The public model catalog. Model ids are the dispatch contract. */
export const MODELS: readonly ModelSpec[] = [
  { id: 'minimax-h3-image', kind: 'image', name: 'H3 图片', timeoutSec: 180 },
  { id: 'minimax-h3-fl2va', kind: 'video', name: 'H3 首尾帧视频', timeoutSec: 600 },
  { id: 'minimax-h3-ref2va', kind: 'video', name: 'H3 参考图视频', timeoutSec: 600 },
  { id: 'minimax-music3', kind: 'music', name: 'Music 3 音乐', timeoutSec: 300 },
  { id: 'seedvr2', kind: 'upscale', name: 'SeedVR2 放大', timeoutSec: 300 }
]

export const MODEL_BY_ID = new Map(MODELS.map((model) => [model.id, model]))

export interface TokenEntry {
  token: string
  user: string
}

export interface Config {
  port: number
  host: string
  dataDir: string
  authMode: AuthMode
  tokens: TokenEntry[]
  serviceTokens: TokenEntry[]
  publicBaseUrl: string
  internalBaseUrl: string
  webhookUrl?: string
  dispatchUrl: string
  dispatchToken: string
  webhookSecret?: string
  signSecret: string
  maxImageBytes: number
  maxMediaBytes: number
  retentionDays: number
  ffmpeg: string
  ffprobe: string
  dispatchStatusTtlMs: number
}

const PLACEHOLDER = /change[-_]?me|replace[-_]?me|example|dev[-_]/i

function positiveInt(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} 必须是正整数`)
  return value
}

function secret(name: string, min: number, fallback?: string): string {
  const value = (process.env[name] ?? fallback ?? '').trim()
  if (value === '') throw new Error(`缺少环境变量 ${name}`)
  if (PLACEHOLDER.test(value)) throw new Error(`${name} 还是示例占位值，换成自己的`)
  if (value.length < min) throw new Error(`${name} 至少 ${min} 个字符`)
  return value
}

function parseTokens(raw: string, name: string, userRequired: boolean): TokenEntry[] {
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .map((entry) => {
      const colon = entry.indexOf(':')
      if (userRequired && colon <= 0) throw new Error(`${name} 每项要写成 用户:令牌`)
      const user = colon > 0 ? entry.slice(0, colon) : 'owner'
      const token = colon > 0 ? entry.slice(colon + 1) : entry
      if (PLACEHOLDER.test(token)) throw new Error(`${name} 里还是示例占位令牌`)
      if (token.length < 8) throw new Error(`${name} 里每个令牌至少 8 个字符`)
      return { token, user }
    })
}

function url(value: string | undefined, name: string): string | undefined {
  const trimmed = value?.trim()
  if (trimmed === undefined || trimmed === '') return undefined
  const parsed = new URL(trimmed)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error(`${name} 只支持 http(s)`)
  return trimmed.replace(/\/$/, '')
}

function loopback(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '::1'
}

export function loadConfig(): Config {
  const rawTokens = process.env.AUTH_TOKENS?.trim() ?? ''
  const authMode = (process.env.AUTH_MODE?.trim() || 'token') as AuthMode
  if (authMode !== 'token' && authMode !== 'none') throw new Error('AUTH_MODE 只能是 token 或 none')
  const host = process.env.HOST?.trim() || '0.0.0.0'
  if (authMode === 'none' && !loopback(host)) throw new Error('AUTH_MODE=none 只适合监听回环地址，外面访问请用 token')
  const tokens = parseTokens(rawTokens, 'AUTH_TOKENS', false)
  if (authMode === 'token' && tokens.length === 0) throw new Error('AUTH_MODE=token 时必须设置 AUTH_TOKENS')
  const serviceTokens = parseTokens(process.env.SERVICE_TOKENS?.trim() ?? '', 'SERVICE_TOKENS', true)
  const webhookUrl = url(process.env.WEBHOOK_URL, 'WEBHOOK_URL')
  const webhookSecret = (process.env.WEBHOOK_SECRET?.trim() ?? '') === '' ? undefined : secret('WEBHOOK_SECRET', 16)
  if (webhookUrl !== undefined && webhookSecret === undefined) throw new Error('设置 WEBHOOK_URL 时也要设置 WEBHOOK_SECRET')
  return {
    port: positiveInt('PORT', 3720),
    host,
    dataDir: path.resolve(process.env.DATA_DIR ?? 'data'),
    authMode,
    tokens,
    serviceTokens,
    publicBaseUrl: (process.env.PUBLIC_BASE_URL?.trim() || 'http://localhost:3720').replace(/\/$/, ''),
    internalBaseUrl: (process.env.INTERNAL_BASE_URL?.trim() || process.env.PUBLIC_BASE_URL?.trim() || 'http://localhost:3720').replace(/\/$/, ''),
    ...(webhookUrl === undefined ? {} : { webhookUrl }),
    dispatchUrl: (process.env.DISPATCH_URL?.trim() || 'http://127.0.0.1:3730').replace(/\/$/, ''),
    dispatchToken: secret('DISPATCH_TOKEN', 16),
    ...(webhookSecret === undefined ? {} : { webhookSecret }),
    signSecret: secret('SIGN_SECRET', 32),
    maxImageBytes: positiveInt('MAX_IMAGE_MB', 30) * 1024 * 1024,
    maxMediaBytes: positiveInt('MAX_MEDIA_MB', 200) * 1024 * 1024,
    retentionDays: positiveInt('RETENTION_DAYS', 14),
    ffmpeg: process.env.FFMPEG ?? 'ffmpeg',
    ffprobe: process.env.FFPROBE ?? 'ffprobe',
    dispatchStatusTtlMs: 3000
  }
}

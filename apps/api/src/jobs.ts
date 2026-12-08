import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { ServerResponse } from 'node:http'

import type { Assets } from './assets.js'
import type { Config, ModelSpec } from './config.js'
import { MODEL_BY_ID, MODELS } from './config.js'
import type { AssetRow, Db, JobKind, JobRow, JobStatus } from './db.js'
import type { Dispatch, DispatchArtifact, DispatchSnapshot } from './dispatch.js'
import { AppError, badRequest, forbidden, notFound } from './errors.js'

export interface GenJob {
  id: string
  kind: JobKind
  model: string
  status: JobStatus
  queuePosition?: number
  estimatedWaitSec?: number
  progress: number
  stageMessage?: string
  params: Record<string, unknown>
  inputs: { assetId: string; url: string; role: string; mime: string }[]
  outputs: {
    assetId: string
    url: string
    posterUrl?: string
    mime: string
    bytes: number
    width?: number
    height?: number
    durationSec?: number
  }[]
  error?: { code: string; message: string }
  createdAt: number
  finishedAt?: number
}

interface Availability {
  online: Map<string, number>
  queued: Map<string, number>
  running: Map<string, number>
  readyWorkers: number
}

const ACTIVE: readonly JobStatus[] = ['queued', 'assigned', 'loading_model', 'running', 'uploading', 'cancelling']
const TERMINAL: readonly JobStatus[] = ['succeeded', 'failed', 'cancelled']
const MAX_ACTIVE_PER_USER = 5
const ARTIFACT_TTL_MS = 3_600_000
const POLL_FAILURES = 5

export const isActive = (status: JobStatus): boolean => ACTIVE.includes(status)

const DISPATCH_ERRORS: Record<string, { code: string; message: string }> = {
  content_rejected: { code: 'content_rejected', message: '内容被模型拒了，换个说法或参考图再试' },
  moderation_rejected: { code: 'content_rejected', message: '内容被模型拒了，换个说法或参考图再试' },
  invalid_input: { code: 'invalid_params', message: '参数模型不认' },
  oom_input_too_large: { code: 'invalid_params', message: '输入太大，模型放不下' },
  timeout: { code: 'timeout', message: '跑太久了，任务超时' },
  model_error: { code: 'model_error', message: '模型出错了' },
  runner_crashed: { code: 'model_error', message: '模型进程崩了' },
  worker_lost: { code: 'upstream_error', message: 'GPU 机掉线了' },
  vram_preempted: { code: 'upstream_error', message: '显存被抢走了' },
  upstream_error: { code: 'upstream_error', message: '调度器出错了' }
}

/** Per-kind request fields, already checked. */
export interface PreparedInput {
  params: Record<string, unknown>
  dispatchInput: (urls: { asset: (id: string) => string }) => Record<string, unknown>
  inputs: { assetId: string; role: string }[]
  priority: 'high' | 'normal' | 'low'
}

function text(value: unknown, field: string, max: number): string {
  if (typeof value !== 'string' || value.trim() === '') throw badRequest(`${field}不能为空`)
  const trimmed = value.trim()
  if (trimmed.length > max) throw badRequest(`${field}太长，最多 ${max} 个字符`)
  return trimmed
}

function optionalText(value: unknown, field: string, max: number): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  return text(value, field, max)
}

function integer(value: unknown, field: string, min: number, max: number, fallback?: number): number {
  if (value === undefined || value === null || value === '') {
    if (fallback !== undefined) return fallback
    throw badRequest(`${field}没给`)
  }
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw badRequest(`${field}要是 ${min}–${max} 的整数`)
  return parsed
}

function bool(value: unknown, fallback: boolean): boolean {
  if (value === undefined || value === null || value === '') return fallback
  if (value === true || value === 'true' || value === 1 || value === '1') return true
  if (value === false || value === 'false' || value === 0 || value === '0') return false
  throw badRequest('开关值只认 true/false')
}

function dimensions(value: unknown): { width: number; height: number } {
  if (value === undefined || value === null || value === '' || value === 'auto') return { width: 1024, height: 1024 }
  if (typeof value !== 'string') throw badRequest('size 写成 1024x1024 这样')
  const match = /^(\d{3,4})x(\d{3,4})$/.exec(value.trim())
  if (match === null) throw badRequest('size 写成 宽x高，比如 1024x1024')
  const width = Number(match[1])
  const height = Number(match[2])
  if (width % 32 !== 0 || height % 32 !== 0) throw badRequest('宽高要是 32 的倍数')
  if (width > 4096 || height > 4096 || width < 256 || height < 256) throw badRequest('宽高要在 256–4096 之间')
  return { width, height }
}

function choice<T extends string>(value: unknown, field: string, options: readonly T[], fallback?: T): T {
  if (value === undefined || value === null || value === '') {
    if (fallback !== undefined) return fallback
    throw badRequest(`${field}没给`)
  }
  if (typeof value !== 'string' || !(options as readonly string[]).includes(value)) throw badRequest(`${field}只能是 ${options.join(' / ')}`)
  return value as T
}

/** Map the UI's preset labels to model-native sizes. */
function videoSize(resolution: '720p' | '1080p', portrait: boolean): { width: number; height: number } {
  const long = resolution === '1080p' ? 1920 : 1344
  const short = resolution === '1080p' ? 1088 : 768
  return portrait ? { width: short, height: long } : { width: long, height: short }
}

function frameCount(duration: number): number {
  const frames = Math.round(duration * 24)
  return 17 * Math.ceil((frames - 5) / 17) + 5
}

function model(kind: JobKind, value: unknown): ModelSpec {
  const fallback = kind === 'image' ? 'minimax-h3-image' : kind === 'video' ? 'minimax-h3-fl2va' : kind === 'music' ? 'minimax-music3' : 'seedvr2'
  const id = typeof value === 'string' && value !== '' ? value : fallback
  const spec = MODEL_BY_ID.get(id)
  if (spec === undefined || spec.kind !== kind) throw badRequest(`这个接口不支持模型 ${id}`)
  return spec
}

export class JobsService {
  readonly #config: Config
  readonly #db: Db
  readonly #assets: Assets
  readonly #dispatch: Dispatch
  readonly #hub = new Map<string, Set<ServerResponse>>()
  readonly #finishing = new Set<string>()
  readonly #timers = new Map<string, NodeJS.Timeout>()
  readonly #published = new Map<string, string>()
  #stopped = false
  #clusterCache: (Availability & { at: number }) | undefined
  #clusterPending: Promise<void> | undefined

  constructor(config: Config, db: Db, assets: Assets, dispatch: Dispatch) {
    this.#config = config
    this.#db = db
    this.#assets = assets
    this.#dispatch = dispatch
  }

  assetFor(user: string, id: string): AssetRow {
    const asset = this.#db.asset(id)
    if (asset === undefined) throw notFound('文件')
    if (asset.user_id !== user) throw forbidden()
    return asset
  }

  /** Fresh-ish cluster availability; a burst of submits shares one fetch. */
  async #availability(): Promise<Availability> {
    const cached = this.#clusterCache
    if (cached !== undefined && Date.now() - cached.at < this.#config.dispatchStatusTtlMs) return cached
    if (this.#clusterPending !== undefined) await this.#clusterPending
    else {
      this.#clusterPending = (async () => {
        const status = await this.#dispatch.cluster()
        this.#clusterCache = {
          at: Date.now(),
          online: new Map(status.models.map((entry) => [entry.model, entry.online])),
          queued: new Map(status.models.map((entry) => [entry.model, entry.queued])),
          running: new Map(status.models.map((entry) => [entry.model, entry.running])),
          readyWorkers: status.readyWorkers
        }
      })()
      try {
        await this.#clusterPending
      } finally {
        this.#clusterPending = undefined
      }
    }
    return this.#clusterCache!
  }

  async modelsView(): Promise<unknown> {
    let availability: Availability | undefined
    let dispatchOk = true
    try {
      availability = await this.#availability()
    } catch {
      dispatchOk = false
    }
    return {
      dispatchOk,
      models: MODELS.map((spec) => {
        const online = availability?.online.get(spec.id) ?? 0
        return {
          id: spec.id,
          kind: spec.kind,
          name: spec.name,
          onlineWorkers: online,
          queueDepth: (availability?.queued.get(spec.id) ?? 0) + (availability?.running.get(spec.id) ?? 0),
          available: online > 0 || (availability?.readyWorkers ?? 0) > 0
        }
      })
    }
  }

  async prepare(kind: JobKind, body: Record<string, unknown>, user: string): Promise<{ spec: ModelSpec; prepared: PreparedInput }> {
    const spec = model(kind, body.model)
    const prompt = kind === 'upscale' ? (optionalText(body.prompt, '提示词', 500) ?? '放大') : text(body.prompt, '提示词', kind === 'music' ? 2000 : 1500)
    const seed = body.seed === undefined || body.seed === '' ? undefined : integer(body.seed, '种子', 0, 4_294_967_295)
    const steps = body.steps === undefined || body.steps === '' ? (kind === 'image' ? 6 : undefined) : integer(body.steps, '步数', 1, 50)
    const size = kind === 'image' ? dimensions(body.size) : undefined
    if (kind === 'image') return { spec, prepared: this.#prepareImage(body, user, prompt, seed, steps!, size!) }
    if (kind === 'video') return { spec, prepared: this.#prepareVideo(spec, body, user, prompt, seed, steps) }
    if (kind === 'music') return { spec, prepared: this.#prepareMusic(body, user, prompt, seed, steps) }
    return { spec, prepared: this.#prepareUpscale(body, user) }
  }

  #prepareImage(body: Record<string, unknown>, user: string, prompt: string, seed: number | undefined, steps: number, size: { width: number; height: number }): PreparedInput {
    const editIds = Array.isArray(body.reference_asset_ids) ? body.reference_asset_ids.map(String) : undefined
    const inputs = (editIds ?? []).map((id, index) => {
      const asset = this.assetFor(user, id)
      if (!asset.mime.startsWith('image/')) throw badRequest('参考图只能是图片')
      return { assetId: id, role: `image_${index + 1}` }
    })
    if (inputs.length > 16) throw badRequest('最多 16 张参考图')
    return {
      params: { prompt, size: `${size.width}x${size.height}`, ...(seed === undefined ? {} : { seed }), steps },
      inputs,
      priority: 'normal',
      dispatchInput: ({ asset }) => ({
        prompt,
        width: size.width,
        height: size.height,
        ...(seed === undefined ? {} : { seed }),
        steps,
        ...(inputs.length === 0 ? {} : { images: inputs.map((input) => asset(input.assetId)) })
      })
    }
  }

  #prepareVideo(spec: ModelSpec, body: Record<string, unknown>, user: string, prompt: string, seed: number | undefined, steps: number | undefined): PreparedInput {
    const mode = spec.id === 'minimax-h3-fl2va' ? 'fl2va' : 'ref2va'
    const duration = Number(body.duration_sec ?? 6)
    if (![3, 6, 10].includes(duration)) throw badRequest('时长只能是 3 / 6 / 10 秒')
    const resolution = choice(body.resolution, '分辨率', ['720p', '1080p'], '720p')
    const withAudio = bool(body.with_audio, true)
    const inputs: { assetId: string; role: string }[] = []
    let firstId: string | undefined
    let lastId: string | undefined
    let refIds: string[] = []
    if (mode === 'fl2va') {
      firstId = text(body.first_frame_asset_id, '首帧', 100)
      if (!this.assetFor(user, firstId).mime.startsWith('image/')) throw badRequest('首帧要是图片')
      inputs.push({ assetId: firstId, role: 'first_frame' })
      if (body.last_frame_asset_id !== undefined && body.last_frame_asset_id !== '') {
        lastId = String(body.last_frame_asset_id)
        if (!this.assetFor(user, lastId).mime.startsWith('image/')) throw badRequest('尾帧要是图片')
        inputs.push({ assetId: lastId, role: 'last_frame' })
      }
    } else {
      const raw = body.reference_asset_ids
      if (!Array.isArray(raw) || raw.length === 0) throw badRequest('参考图视频至少给 1 张参考图')
      if (raw.length > 4) throw badRequest('参考图最多 4 张')
      refIds = raw.map(String)
      for (const [index, id] of refIds.entries()) {
        if (!this.assetFor(user, id).mime.startsWith('image/')) throw badRequest('参考图只能是图片')
        inputs.push({ assetId: id, role: `reference_${index + 1}` })
      }
    }
    const probe = inputs[0] === undefined ? undefined : this.#db.asset(inputs[0].assetId)
    const portrait = probe !== undefined && probe.width !== null && probe.height !== null && probe.width < probe.height
    const dims = videoSize(resolution, portrait)
    return {
      params: { prompt, duration_sec: duration, resolution, with_audio: withAudio, ...(seed === undefined ? {} : { seed }), ...(steps === undefined ? {} : { steps }) },
      inputs,
      priority: 'normal',
      dispatchInput: ({ asset }) => ({
        prompt,
        duration_sec: duration,
        frames: frameCount(duration),
        width: dims.width,
        height: dims.height,
        with_audio: withAudio,
        ...(firstId === undefined ? {} : { first_frame_url: asset(firstId) }),
        ...(lastId === undefined ? {} : { last_frame_url: asset(lastId) }),
        ...(refIds.length === 0 ? {} : { reference_urls: refIds.map(asset) }),
        ...(seed === undefined ? {} : { seed })
      })
    }
  }

  #prepareMusic(body: Record<string, unknown>, user: string, prompt: string, seed: number | undefined, steps: number | undefined): PreparedInput {
    const duration = integer(body.duration_sec, '时长', 10, 300, 60)
    const instrumental = bool(body.instrumental, false)
    const lyrics = optionalText(body.lyrics, '歌词', 8000)
    const format = choice(body.output_format, '格式', ['mp3', 'wav'], 'mp3')
    const inputs: { assetId: string; role: string }[] = []
    let referenceId: string | undefined
    if (body.reference_audio_asset_id !== undefined && body.reference_audio_asset_id !== '') {
      referenceId = String(body.reference_audio_asset_id)
      if (!this.assetFor(user, referenceId).mime.startsWith('audio/')) throw badRequest('参考音频要是音频文件')
      inputs.push({ assetId: referenceId, role: 'reference_audio' })
    }
    return {
      params: { prompt, duration_sec: duration, instrumental, output_format: format, ...(lyrics === undefined ? {} : { lyrics }), ...(seed === undefined ? {} : { seed }), ...(steps === undefined ? {} : { steps }) },
      inputs,
      priority: 'normal',
      dispatchInput: ({ asset }) => ({
        prompt,
        duration_sec: duration,
        instrumental,
        output_format: format,
        ...(lyrics === undefined ? {} : { lyrics }),
        ...(referenceId === undefined ? {} : { reference_audio_url: asset(referenceId) }),
        ...(seed === undefined ? {} : { seed })
      })
    }
  }

  #prepareUpscale(body: Record<string, unknown>, user: string): PreparedInput {
    const inputId = text(body.input_asset_id, '要放大的文件', 100)
    const input = this.assetFor(user, inputId)
    if (!input.mime.startsWith('image/') && !input.mime.startsWith('video/')) throw badRequest('只能放大图片或视频')
    const scale = integer(body.scale, '倍数', 2, 4)
    if (scale !== 2 && scale !== 4) throw badRequest('倍数只能是 2 或 4')
    const target = body.target_resolution === undefined || body.target_resolution === '' ? undefined : choice(body.target_resolution, '目标分辨率', ['1080p', '4k'])
    return {
      params: { scale, ...(target === undefined ? {} : { target_resolution: target }), prompt: '放大' },
      inputs: [{ assetId: inputId, role: 'input' }],
      priority: 'normal',
      dispatchInput: ({ asset }) => ({ input_url: asset(inputId), input_mime: input.mime, scale, ...(target === undefined ? {} : { target_resolution: target }) })
    }
  }

  async submit(kind: JobKind, body: Record<string, unknown>, user: string): Promise<GenJob> {
    if (this.#db.activeCount(user) >= MAX_ACTIVE_PER_USER) throw new AppError(429, 'queue_full', `最多同时排 ${MAX_ACTIVE_PER_USER} 个任务，等一个跑完再交`)
    const { spec, prepared } = await this.prepare(kind, body, user)
    const id = `job_${randomUUID().replaceAll('-', '')}`
    this.#db.transaction(() => {
      this.#db.insertJob({ id, userId: user, kind, model: spec.id, params: JSON.stringify(prepared.params), priority: prepared.priority, createdAt: Date.now() })
      for (const [index, input] of prepared.inputs.entries()) this.#db.addInput(id, input.assetId, input.role, index)
    })
    let dispatched: Awaited<ReturnType<Dispatch['submit']>>
    try {
      dispatched = await this.#dispatch.submit({
        modelKey: spec.id,
        userId: user,
        kind,
        priority: prepared.priority,
        timeoutSec: spec.timeoutSec,
        idempotencyKey: id,
        input: prepared.dispatchInput({ asset: (assetId) => this.#assets.url(assetId, ARTIFACT_TTL_MS * 2, this.#config.internalBaseUrl) })
      })
    } catch (error) {
      this.#db.deleteJob(id)
      throw error
    }
    this.#db.updateJob(id, { dispatch_id: dispatched.id, queue_position: dispatched.queuePosition ?? null, eta_sec: dispatched.estimatedWaitSec ?? null })
    this.#watch(id)
    this.publish(id)
    return this.view(this.#db.job(id)!, user)
  }

  activeCount(user: string): number {
    return this.#db.activeCount(user)
  }

  async uploadAsset(user: string, buffer: Buffer, filename: string, declaredMime: string): Promise<AssetRow> {
    return this.#assets.save({ user, buffer, filename, declaredMime })
  }

  /** Resume every unfinished job left behind by a restart. */
  async resume(): Promise<void> {
    for (const job of this.#db.activeJobs()) {
      if (job.dispatch_id === null) await this.#finish(job, 'failed', { code: 'upstream_error', message: '提交中断了，重新提交一次' })
      else this.#watch(job.id)
    }
  }

  #watch(id: string): void {
    if (this.#timers.has(id)) return
    let failures = 0
    const tick = async (): Promise<void> => {
      this.#timers.delete(id)
      if (this.#stopped) return
      let job: JobRow | undefined
      try {
        job = this.#db.job(id)
      } catch (error) {
        if (this.#stopped) return
        failures += 1
        console.error('poll job', id, error)
        this.#timers.set(id, setTimeout(() => void tick(), failures > POLL_FAILURES ? 5_000 : 1_000))
        return
      }
      if (job === undefined || !isActive(job.status)) return
      const timeoutMs = (MODEL_BY_ID.get(job.model)?.timeoutSec ?? 300) * 1000 + 120_000
      if (job.started_at !== null && Date.now() - job.started_at > timeoutMs) {
        await this.#finish(job, 'failed', { code: 'timeout', message: '跑太久了，任务超时' })
        return
      }
      if (job.dispatch_id === null) return
      try {
        const snapshot = await this.#dispatch.snapshot(job.dispatch_id, job.user_id)
        if (this.#stopped) return
        failures = 0
        await this.#apply(job, snapshot)
      } catch {
        if (this.#stopped) return
        failures += 1
        if (failures > POLL_FAILURES) {
          await this.#dispatch.cancel(job.dispatch_id, job.user_id).catch(() => undefined)
          if (this.#stopped) return
          await this.#finish(job, 'failed', { code: 'upstream_error', message: '调度器一直连不上，任务中断了' })
          return
        }
      }
      if (this.#stopped) return
      let current: JobRow | undefined
      try {
        current = this.#db.job(id)
      } catch (error) {
        if (this.#stopped) return
        failures += 1
        console.error('poll job', id, error)
        this.#timers.set(id, setTimeout(() => void tick(), failures > POLL_FAILURES ? 5_000 : 1_000))
        return
      }
      if (current !== undefined && isActive(current.status)) this.#timers.set(id, setTimeout(() => void tick(), 1_000))
    }
    this.#timers.set(id, setTimeout(() => void tick(), 300))
  }

  /** Webhook from dispatch: apply at once instead of waiting for the next tick. */
  async applyWebhook(dispatchId: string, snapshot: DispatchSnapshot): Promise<void> {
    const row = this.#db.raw.prepare('SELECT * FROM jobs WHERE dispatch_id = ?').get(dispatchId) as JobRow | undefined
    if (row !== undefined && isActive(row.status)) await this.#apply(row, snapshot)
  }

  #update(job: JobRow, fields: Parameters<Db['updateActive']>[1]): boolean {
    const changed = Object.entries(fields).some(([key, value]) => job[key as keyof JobRow] !== value)
    if (!changed) return false
    this.#db.updateActive(job.id, fields)
    return true
  }

  #signature(job: JobRow): string {
    return [job.status, job.progress, job.queue_position, job.eta_sec, job.stage, job.error_code].join('|')
  }

  async #apply(job: JobRow, snapshot: DispatchSnapshot): Promise<void> {
    const current = this.#db.job(job.id)
    if (current === undefined || TERMINAL.includes(current.status)) return
    const progress = snapshot.progress?.progress
    const stage = snapshot.progress?.message ?? snapshot.progress?.stage
    let changed = false
    switch (snapshot.status) {
      case 'queued':
        changed = this.#update(current, { status: 'queued', queue_position: snapshot.queuePosition, eta_sec: null, progress: 0 })
        break
      case 'assigned':
        changed = this.#update(current, { status: 'loading_model', progress: 0, queue_position: null, started_at: current.started_at ?? Date.now(), stage: '正在加载模型' })
        break
      case 'loading_model':
        changed = this.#update(current, {
          status: 'loading_model',
          progress: Math.max(current.progress, Math.min(0.1, progress ?? 0)),
          queue_position: null,
          started_at: current.started_at ?? Date.now(),
          stage: stage ?? '正在加载模型'
        })
        break
      case 'running':
      case 'uploading':
        changed = this.#update(current, {
          status: snapshot.status,
          progress: Math.max(current.progress, Math.min(0.99, progress ?? current.progress)),
          queue_position: null,
          started_at: current.started_at ?? Date.now(),
          stage: stage ?? (snapshot.status === 'uploading' ? '正在保存结果' : '生成中')
        })
        break
      case 'cancelling':
        changed = this.#update(current, { status: 'cancelling', stage: '正在取消' })
        break
      case 'succeeded':
        await this.#finish(job, 'succeeded', undefined, snapshot.artifacts)
        return
      case 'failed': {
        const code = snapshot.error?.code ?? 'model_error'
        await this.#finish(job, 'failed', DISPATCH_ERRORS[code] ?? { code: 'model_error', message: '模型出错了' })
        return
      }
      case 'cancelled':
        await this.#finish(job, 'cancelled')
        return
      default:
        break
    }
    if (changed) this.publish(job.id)
  }

  async #finish(job: JobRow, status: JobStatus, error?: { code: string; message: string }, artifacts?: DispatchArtifact[]): Promise<void> {
    if (this.#finishing.has(job.id)) return
    const current = this.#db.job(job.id)
    if (current === undefined || TERMINAL.includes(current.status)) return
    this.#finishing.add(job.id)
    clearTimeout(this.#timers.get(job.id))
    this.#timers.delete(job.id)
    if (status === 'succeeded') {
      const dir = await mkdtemp(path.join(tmpdir(), 'gen-out-'))
      const saved: AssetRow[] = []
      try {
        if (artifacts === undefined || artifacts.length === 0) throw new AppError(502, 'upstream_error', '调度器说好了，但没给结果文件')
        if (job.dispatch_id === null) throw new AppError(502, 'upstream_error', '任务没有调度器编号')
        for (const [index, artifact] of artifacts.entries()) {
          const tmp = path.join(dir, `${index}-${path.basename(artifact.name || 'output')}`)
          await this.#dispatch.download(job.dispatch_id, artifact.name, job.user_id, tmp)
          saved.push(await this.#assets.save({ user: job.user_id, buffer: await readFile(tmp), filename: artifact.name || 'output', declaredMime: artifact.mime }))
        }
        this.#db.transaction(() => {
          for (const [index, asset] of saved.entries()) this.#db.addOutput(job.id, asset.id, index)
          this.#db.updateActive(job.id, { status: 'succeeded', progress: 1, finished_at: Date.now(), error_code: null, error_message: null, stage: null })
        })
      } catch {
        for (const asset of saved) await this.#assets.remove(asset).catch(() => undefined)
        this.#db.updateActive(job.id, { status: 'failed', finished_at: Date.now(), error_code: 'upstream_error', error_message: '结果保存失败，稍后重试', stage: null })
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    } else {
      this.#db.updateActive(job.id, {
        status,
        finished_at: Date.now(),
        error_code: error?.code ?? (status === 'cancelled' ? 'cancelled' : null),
        error_message: error?.message ?? (status === 'cancelled' ? '已取消' : null),
        stage: null
      })
    }
    this.#finishing.delete(job.id)
    this.publish(job.id)
    this.closeStreams(job.id)
  }

  async cancel(id: string, user: string): Promise<GenJob> {
    const job = this.#owned(id, user)
    if (!isActive(job.status)) return this.view(job, user)
    if (job.dispatch_id === null) {
      this.#db.updateJob(id, { cancel_requested: 1 })
      await this.#finish(job, 'cancelled')
      return this.view(this.#db.job(id)!, user)
    }
    try {
      await this.#dispatch.cancel(job.dispatch_id, user)
    } catch (error) {
      if (!(error instanceof AppError && error.status === 404)) throw error
    }
    this.#db.updateActive(id, { cancel_requested: 1, status: 'cancelling', stage: '正在取消' })
    this.publish(id)
    return this.view(this.#db.job(id)!, user)
  }

  async remove(id: string, user: string): Promise<void> {
    const job = this.#owned(id, user)
    if (isActive(job.status)) await this.cancel(id, user)
    const outputs = this.#db.outputAssets(id)
    this.#db.deleteJob(id)
    for (const asset of outputs) {
      if (this.#db.assetReferenced(asset.id, id)) continue
      await this.#assets.remove(asset)
      if (asset.poster_id === null || this.#db.assetReferenced(asset.poster_id)) continue
      const poster = this.#db.asset(asset.poster_id)
      if (poster !== undefined) await this.#assets.remove(poster)
    }
  }

  #owned(id: string, user: string): JobRow {
    const job = this.#db.job(id)
    if (job === undefined) throw notFound('任务')
    if (job.user_id !== user) throw forbidden()
    return job
  }

  view(job: JobRow, user: string): GenJob {
    if (job.user_id !== user) throw forbidden()
    const outputs = this.#db.outputAssets(job.id).map((asset) => ({
      assetId: asset.id,
      url: this.#assets.pathUrl(asset.id, ARTIFACT_TTL_MS),
      ...(asset.poster_id === null ? {} : { posterUrl: this.#assets.pathUrl(asset.poster_id, ARTIFACT_TTL_MS) }),
      mime: asset.mime,
      bytes: asset.bytes,
      ...(asset.width === null ? {} : { width: asset.width }),
      ...(asset.height === null ? {} : { height: asset.height }),
      ...(asset.duration_sec === null ? {} : { durationSec: asset.duration_sec })
    }))
    return {
      id: job.id,
      kind: job.kind,
      model: job.model,
      status: job.status,
      ...(job.queue_position === null || job.status !== 'queued' ? {} : { queuePosition: job.queue_position }),
      ...(job.eta_sec === null ? {} : { estimatedWaitSec: job.eta_sec }),
      progress: job.progress,
      ...(job.stage === null ? {} : { stageMessage: job.stage }),
      params: JSON.parse(job.params) as Record<string, unknown>,
      inputs: this.#db.inputs(job.id).map((input) => {
        const asset = this.#db.asset(input.asset_id)
        return { assetId: input.asset_id, url: this.#assets.pathUrl(input.asset_id, ARTIFACT_TTL_MS), role: input.role, mime: asset?.mime ?? 'application/octet-stream' }
      }),
      outputs,
      ...(job.error_code === null ? {} : { error: { code: job.error_code, message: job.error_message ?? '出错了' } }),
      createdAt: job.created_at,
      ...(job.finished_at === null ? {} : { finishedAt: job.finished_at })
    }
  }

  list(options: { userId: string; kind?: JobKind; status?: JobStatus; q?: string; before?: number; cursorId?: string; limit?: number }): GenJob[] {
    return this.#db
      .listJobs({ ...options, limit: Math.min(options.limit ?? 30, 100) })
      .map((job) => this.view(job, options.userId))
  }

  get(id: string, user: string): GenJob {
    return this.view(this.#owned(id, user), user)
  }

  publish(id: string): void {
    const sockets = this.#hub.get(id)
    const job = this.#db.job(id)
    if (sockets === undefined || job === undefined) return
    const signature = this.#signature(job)
    if (this.#published.get(id) === signature) return
    this.#published.set(id, signature)
    const data = JSON.stringify(this.view(job, job.user_id))
    for (const socket of sockets) if (!socket.writableEnded && !socket.destroyed) socket.write(`event: job\ndata: ${data}\n\n`)
  }

  subscribe(id: string, user: string, socket: ServerResponse): () => void {
    const job = this.#owned(id, user)
    let sockets = this.#hub.get(id)
    if (sockets === undefined) {
      sockets = new Set()
      this.#hub.set(id, sockets)
    }
    sockets.add(socket)
    const keep = setInterval(() => {
      if (!socket.writableEnded && !socket.destroyed) socket.write(': keep-alive\n\n')
    }, 15_000)
    keep.unref()
    const first = JSON.stringify(this.view(job, user))
    this.#published.set(id, this.#signature(job))
    socket.write(`event: job\ndata: ${first}\n\n`)
    if (TERMINAL.includes(job.status)) socket.end()
    return () => {
      clearInterval(keep)
      sockets.delete(socket)
      if (sockets.size === 0) this.#hub.delete(id)
    }
  }

  closeStreams(id: string): void {
    const sockets = this.#hub.get(id)
    if (sockets !== undefined) for (const socket of sockets) if (!socket.writableEnded) socket.end()
    this.#hub.delete(id)
    this.#published.delete(id)
  }

  stopAll(): void {
    this.#stopped = true
    for (const timer of this.#timers.values()) clearTimeout(timer)
    this.#timers.clear()
    for (const sockets of this.#hub.values()) for (const socket of sockets) if (!socket.writableEnded) socket.end()
    this.#hub.clear()
  }

  async sweep(): Promise<void> {
    const cutoff = Date.now() - this.#config.retentionDays * 86_400_000
    for (const job of this.#db.expiredJobs(cutoff)) {
      const outputs = this.#db.outputAssets(job.id)
      this.#db.deleteJob(job.id)
      for (const asset of outputs) {
        if (this.#db.assetReferenced(asset.id, job.id)) continue
        await this.#assets.remove(asset).catch(() => undefined)
        if (asset.poster_id === null || this.#db.assetReferenced(asset.poster_id)) continue
        const poster = this.#db.asset(asset.poster_id)
        if (poster !== undefined) await this.#assets.remove(poster).catch(() => undefined)
      }
    }
    for (const asset of this.#db.unreferencedAssets(cutoff)) await this.#assets.remove(asset).catch(() => undefined)
  }
}

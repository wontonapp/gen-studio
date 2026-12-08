import { Readable } from 'node:stream'
import { createWriteStream } from 'node:fs'
import { pipeline } from 'node:stream/promises'

import type { Config, ModelSpec } from './config.js'
import type { JobKind } from './db.js'
import { AppError, badRequest, notFound } from './errors.js'

export interface DispatchSubmit {
  modelKey: string
  userId: string
  kind: JobKind
  priority: 'high' | 'normal' | 'low'
  timeoutSec: number
  idempotencyKey: string
  input: Record<string, unknown>
}

export interface DispatchArtifact {
  name: string
  mime: string
  bytes: number
  sha256: string
}

export interface DispatchSnapshot {
  id: string
  status: string
  queuePosition: number | null
  progress: { stage?: string; progress?: number; message?: string } | null
  error: { code: string; message: string } | null
  artifacts: DispatchArtifact[]
}

export interface ClusterModel {
  model: string
  online: number
  queued: number
  running: number
}

export interface ClusterStatus {
  models: ClusterModel[]
  readyWorkers: number
}

interface ErrorBody {
  error?: { code?: string; message?: string }
}

/** Typed client for vram-dispatch's public protocol. */
export class Dispatch {
  readonly #config: Config

  constructor(config: Config) {
    this.#config = config
  }

  #headers(user: string, json = false): Record<string, string> {
    return {
      authorization: `Bearer ${this.#config.dispatchToken}`,
      'x-on-behalf-of': user,
      ...(json ? { 'content-type': 'application/json' } : {})
    }
  }

  async #call(path: string, user: string, init: RequestInit = {}, timeoutMs = 15_000): Promise<Response> {
    try {
      return await fetch(`${this.#config.dispatchUrl}${path}`, {
        ...init,
        headers: { ...this.#headers(user), ...(init.headers as Record<string, string> | undefined) },
        signal: AbortSignal.timeout(timeoutMs)
      })
    } catch {
      throw new AppError(502, 'upstream_error', '调度器暂时连不上，稍后再试')
    }
  }

  async #json(response: Response): Promise<unknown> {
    const body = (await response.json().catch(() => undefined)) as unknown
    if (response.ok) return body
    throw this.#rejection(response.status, body as ErrorBody | undefined)
  }

  #rejection(status: number, body: ErrorBody | undefined): AppError {
    const code = body?.error?.code ?? ''
    if (status === 429 && code === 'quota_exceeded') return new AppError(429, 'queue_full', '排队满了，等前面的任务跑完再试')
    if (status === 422) return new AppError(422, 'invalid_params', '调度器不认这组参数')
    if (status === 404) return notFound('任务')
    if (status === 409) return new AppError(409, 'conflict', '任务已经结束了')
    if (status === 401 || status === 403) return new AppError(502, 'upstream_error', '调度器不认我们的服务身份')
    if (status === 503) return new AppError(502, 'upstream_error', '调度器暂时不可用，稍后再试')
    return new AppError(502, 'upstream_error', '调度器出错了，稍后再试')
  }

  async submit(payload: DispatchSubmit): Promise<{ id: string; queuePosition?: number; estimatedWaitSec?: number }> {
    const body: Record<string, unknown> = {
      modelKey: payload.modelKey,
      userId: payload.userId,
      kind: payload.kind,
      priority: payload.priority,
      timeoutSec: payload.timeoutSec,
      idempotencyKey: payload.idempotencyKey,
      input: payload.input,
      ...(this.#config.webhookUrl === undefined ? {} : { webhookUrl: this.#config.webhookUrl })
    }
    const response = await this.#call('/v1/jobs', payload.userId, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }, 20_000)
    const parsed = (await this.#json(response)) as { jobId?: string; queuePosition?: number; estimatedWaitSec?: number } | undefined
    if (typeof parsed?.jobId !== 'string' || parsed.jobId === '') throw new AppError(502, 'upstream_error', '调度器没有返回任务号')
    return {
      id: parsed.jobId,
      ...(typeof parsed.queuePosition === 'number' ? { queuePosition: parsed.queuePosition } : {}),
      ...(typeof parsed.estimatedWaitSec === 'number' ? { estimatedWaitSec: parsed.estimatedWaitSec } : {})
    }
  }

  async snapshot(id: string, user: string): Promise<DispatchSnapshot> {
    const response = await this.#call(`/v1/jobs/${encodeURIComponent(id)}`, user, {}, 10_000)
    const body = (await this.#json(response)) as Partial<DispatchSnapshot> | undefined
    if (typeof body?.id !== 'string' || typeof body.status !== 'string') throw new AppError(502, 'upstream_error', '调度器返回了看不懂的任务状态')
    return {
      id: body.id,
      status: body.status,
      queuePosition: typeof body.queuePosition === 'number' ? body.queuePosition : null,
      progress: body.progress ?? null,
      error: body.error ?? null,
      artifacts: Array.isArray(body.artifacts) ? body.artifacts : []
    }
  }

  async cancel(id: string, user: string): Promise<void> {
    const response = await this.#call(`/v1/jobs/${encodeURIComponent(id)}/cancel`, user, { method: 'POST' }, 10_000)
    if (response.status === 409) return
    if (!response.ok) await this.#json(response)
  }

  async cluster(): Promise<ClusterStatus> {
    const response = await this.#call('/v1/cluster/status', '', {}, 5_000)
    const body = (await this.#json(response)) as
      | {
          workers?: { state?: string; loadedModels?: string[]; running?: { modelKey?: string }[] }[]
          queue?: { byModel?: { modelKey?: string; queued?: number }[] }
        }
      | undefined
    const counts = new Map<string, ClusterModel>()
    let readyWorkers = 0
    const add = (model: string): ClusterModel => {
      const current = counts.get(model) ?? { model, online: 0, queued: 0, running: 0 }
      counts.set(model, current)
      return current
    }
    for (const worker of body?.workers ?? []) {
      if (worker.state === 'offline') continue
      readyWorkers += 1
      for (const key of worker.loadedModels ?? []) if (typeof key === 'string') add(key).online += worker.state === 'ready' ? 1 : 0
      for (const entry of worker.running ?? []) if (typeof entry.modelKey === 'string') add(entry.modelKey).running += 1
    }
    for (const entry of body?.queue?.byModel ?? []) if (typeof entry.modelKey === 'string') add(entry.modelKey).queued = entry.queued ?? 0
    return { models: [...counts.values()], readyWorkers }
  }

  /** Copy one artifact from the control plane into a local file. */
  async download(id: string, name: string, user: string, dest: string): Promise<void> {
    const response = await this.#call(`/v1/jobs/${encodeURIComponent(id)}/artifacts/${encodeURIComponent(name)}`, user, {}, 300_000)
    if (!response.ok || response.body === null) throw new AppError(502, 'upstream_error', '结果文件取不下来')
    await pipeline(Readable.fromWeb(response.body as import('node:stream/web').ReadableStream), createWriteStream(dest, { mode: 0o600 }))
  }
}

export function assertModel(spec: ModelSpec | undefined): ModelSpec {
  if (spec === undefined) throw badRequest('不支持这个模型')
  return spec
}

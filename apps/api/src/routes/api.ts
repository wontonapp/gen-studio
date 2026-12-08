import type { FastifyInstance } from 'fastify'

import type { Assets } from '../assets.js'
import type { Auth } from '../auth.js'
import type { Db, JobKind, JobStatus } from '../db.js'
import { badRequest, forbidden, notFound, unauthorized } from '../errors.js'
import type { JobsService } from '../jobs.js'

const KINDS: readonly JobKind[] = ['image', 'video', 'music', 'upscale']
const STATUSES: readonly JobStatus[] = ['queued', 'assigned', 'loading_model', 'running', 'uploading', 'cancelling', 'succeeded', 'failed', 'cancelled']

export interface ApiOptions {
  auth: Auth
  assets: Assets
  db: Db
  jobs: JobsService
  authMode: 'token' | 'none'
}

export function registerApi(app: FastifyInstance, options: ApiOptions): void {
  app.get('/api/config', async () => ({ authMode: options.authMode }))

  app.get('/api/models', async (request) => {
    options.auth.identify(request)
    return options.jobs.modelsView()
  })

  app.post('/api/assets', async (request) => {
    const me = options.auth.identify(request)
    const part = await request.file()
    if (part === undefined) throw badRequest('没有收到文件')
    const buffer = await part.toBuffer()
    return toAssetView(options, me.user, await options.assets.save({ user: me.user, buffer, filename: part.filename, declaredMime: part.mimetype }))
  })

  app.get<{ Params: { id: string } }>('/api/assets/:id', async (request, reply) => {
    const query = request.query as { exp?: string; sig?: string }
    const signed = query.exp !== undefined && query.sig !== undefined
    const me = signed ? undefined : options.auth.identify(request)
    const asset = options.db.asset(request.params.id)
    if (asset === undefined) throw notFound('文件')
    if (!signed && me !== undefined && asset.user_id !== me.user) throw forbidden()
    await options.assets.send(request, reply, asset)
    return reply
  })

  app.get('/api/jobs', async (request) => {
    const me = options.auth.identify(request)
    if (me.user !== undefined && me.user === '') throw unauthorized()
    const query = request.query as { kind?: string; status?: string; q?: string; before?: string; beforeId?: string; limit?: string }
    const kind = query.kind !== undefined && (KINDS as readonly string[]).includes(query.kind) ? (query.kind as JobKind) : undefined
    const status = query.status !== undefined && (STATUSES as readonly string[]).includes(query.status) ? (query.status as JobStatus) : undefined
    const before = query.before === undefined ? undefined : Number(query.before)
    if (before !== undefined && !Number.isFinite(before)) throw badRequest('before 要是毫秒时间戳')
    const limit = query.limit === undefined ? 24 : Number(query.limit)
    if (!Number.isInteger(limit) || limit < 1) throw badRequest('limit 要是正整数')
    const capped = Math.min(limit, 100)
    const jobs = options.jobs.list({
      userId: me.user,
      ...(kind === undefined ? {} : { kind }),
      ...(status === undefined ? {} : { status }),
      ...(query.q === undefined ? {} : { q: query.q }),
      ...(before === undefined ? {} : { before }),
      ...(query.beforeId === undefined ? {} : { cursorId: query.beforeId }),
      limit: capped
    })
    const last = jobs.at(-1)
    return { jobs, nextBefore: jobs.length === capped && last !== undefined ? last.createdAt : null, nextId: jobs.length === capped && last !== undefined ? last.id : null }
  })

  app.get<{ Params: { id: string } }>('/api/jobs/:id', async (request) => {
    const me = options.auth.identify(request)
    return options.jobs.get(request.params.id, me.user)
  })

  app.get<{ Params: { id: string } }>('/api/jobs/:id/events', async (request, reply) => {
    const me = options.auth.identify(request, true)
    const id = request.params.id
    const job = options.jobs.get(id, me.user)
    reply.hijack()
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no'
    })
    let closed = false
    const unsubscribe = options.jobs.subscribe(job.id, me.user, reply.raw)
    const close = (): void => {
      if (closed) return
      closed = true
      unsubscribe()
      reply.raw.destroy()
    }
    request.raw.on('close', close)
  })

  app.post<{ Params: { id: string } }>('/api/jobs/:id/cancel', async (request) => {
    const me = options.auth.identify(request)
    return options.jobs.cancel(request.params.id, me.user)
  })

  app.delete<{ Params: { id: string } }>('/api/jobs/:id', async (request, reply) => {
    const me = options.auth.identify(request)
    await options.jobs.remove(request.params.id, me.user)
    reply.code(204)
    return null
  })
}

export function toAssetView(options: Pick<ApiOptions, 'assets'>, _user: string, asset: { id: string; name: string; mime: string; bytes: number; width: number | null; height: number | null; duration_sec: number | null }): Record<string, unknown> {
  return {
    assetId: asset.id,
    name: asset.name,
    url: options.assets.pathUrl(asset.id),
    mime: asset.mime,
    bytes: asset.bytes,
    ...(asset.width === null ? {} : { width: asset.width }),
    ...(asset.height === null ? {} : { height: asset.height }),
    ...(asset.duration_sec === null ? {} : { durationSec: asset.duration_sec })
  }
}

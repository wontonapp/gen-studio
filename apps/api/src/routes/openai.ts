import { readFile } from 'node:fs/promises'

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

import { detect, type Assets } from '../assets.js'
import type { Auth } from '../auth.js'
import type { Config } from '../config.js'
import { MODELS } from '../config.js'
import type { Db, JobRow } from '../db.js'
import { AppError, badRequest, notFound } from '../errors.js'
import type { GenJob, JobsService } from '../jobs.js'

export interface OpenAIOptions {
  auth: Auth
  assets: Assets
  config: Config
  db: Db
  jobs: JobsService
}

const TERMINAL = new Set(['succeeded', 'failed', 'cancelled'])

function format(value: unknown): 'url' | 'b64_json' {
  if (value === undefined || value === '') return 'url'
  if (value === 'url' || value === 'b64_json') return value
  throw badRequest('response_format 只能是 url 或 b64_json')
}

function count(value: unknown): number {
  if (value === undefined || value === '') return 1
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 4) throw badRequest('n 只能是 1–4')
  return parsed
}

async function waitFor(_request: FastifyRequest, reply: FastifyReply, options: OpenAIOptions, id: string, userId: string): Promise<GenJob> {
  const deadline = Date.now() + 660_000
  let aborted = false
  const close = (): void => {
    if (!reply.raw.writableEnded) aborted = true
  }
  reply.raw.once('close', close)
  try {
    for (;;) {
      const job = options.jobs.get(id, userId)
      if (TERMINAL.has(job.status)) return job
      if (aborted) throw new AppError(499, 'client_closed', '客户端断开了')
      if (Date.now() > deadline) throw new AppError(504, 'timeout', '等结果超时了')
      await new Promise((resolve) => setTimeout(resolve, 400))
    }
  } finally {
    reply.raw.off('close', close)
  }
}

function failure(job: GenJob): never {
  const code = job.error?.code ?? 'model_error'
  const status = code === 'content_rejected' || code === 'invalid_params' ? 422 : code === 'timeout' ? 504 : code === 'model_offline' ? 503 : 502
  throw new AppError(status, code, job.error?.message ?? '生成失败')
}

async function imageData(options: OpenAIOptions, job: GenJob, formatValue: 'url' | 'b64_json'): Promise<Record<string, unknown>[]> {
  if (job.status !== 'succeeded') failure(job)
  const data: Record<string, unknown>[] = []
  for (const output of job.outputs) {
    if (formatValue === 'b64_json') {
      const asset = options.db.asset(output.assetId)
      if (asset === undefined) continue
      data.push({ b64_json: (await readFile(asset.path)).toString('base64'), asset_id: output.assetId })
    } else {
      data.push({ url: options.assets.url(output.assetId), asset_id: output.assetId })
    }
  }
  if (data.length === 0) throw new AppError(502, 'model_error', '生成成功但没有图')
  return data
}

async function respond(options: OpenAIOptions, jobs: GenJob[], formatValue: 'url' | 'b64_json', seed: unknown): Promise<Record<string, unknown>> {
  const data: Record<string, unknown>[] = []
  for (const job of jobs) data.push(...(await imageData(options, job, formatValue)))
  const first = jobs[0]
  return {
    created: Math.floor((first?.createdAt ?? Date.now()) / 1000),
    data,
    size: first?.params.size ?? 'auto',
    ...(typeof seed === 'number' && Number.isFinite(seed) ? { seed } : {}),
    ...(first === undefined ? {} : { job_id: first.id })
  }
}

function style(options: OpenAIOptions, reply: { header: (name: string, value: string) => unknown }, job: GenJob): void {
  reply.header('location', `${options.config.publicBaseUrl}/api/jobs/${job.id}`)
}

function seedOf(value: unknown): number | undefined {
  return value === undefined || value === '' ? undefined : Number(value)
}

export function registerOpenAI(app: FastifyInstance, options: OpenAIOptions): void {
  app.get('/v1/models', async (request) => {
    options.auth.identify(request)
    return {
      object: 'list',
      data: MODELS.map((spec) => ({ id: spec.id, object: 'model', owned_by: 'gen-studio', kind: spec.kind }))
    }
  })

  app.post('/v1/images/generations', async (request, reply) => {
    const me = options.auth.identify(request)
    const body = (request.body ?? {}) as Record<string, unknown>
    const n = count(body.n)
    const formatValue = format(body.response_format)
    if (options.jobs.activeCount(me.user) + n > 5) throw new AppError(429, 'queue_full', '最多同时排 5 个任务，等一个跑完再交')
    const async = String(request.headers.prefer ?? '').includes('respond-async')
    const submitted: GenJob[] = []
    for (let index = 0; index < n; index += 1) submitted.push(await options.jobs.submit('image', body, me.user))
    const first = submitted[0]
    if (first === undefined) throw new AppError(502, 'model_error', '没有任务')
    style(options, reply, first)
    if (async) {
      reply.code(202)
      return submitted.length === 1 ? first : { jobs: submitted.map((job) => job.id), job_id: first.id }
    }
    const done: GenJob[] = []
    for (const job of submitted) done.push(await waitFor(request, reply, options, job.id, me.user))
    return respond(options, done, formatValue, seedOf(body.seed))
  })

  app.post('/v1/images/edits', async (request, reply) => {
    const me = options.auth.identify(request)
    if (!request.isMultipart()) throw new AppError(415, 'invalid_params', '要用 multipart/form-data 上传图片')
    const fields: Record<string, string> = {}
    const uploaded: { id: string }[] = []
    try {
      for await (const part of request.parts()) {
        if (part.type === 'file') {
          if (part.fieldname !== 'image' && part.fieldname !== 'image[]') throw badRequest('图片字段名要用 image 或 image[]')
          if (uploaded.length >= 16) throw badRequest('最多 16 张参考图')
          const buffer = await part.toBuffer()
          const detected = detect(buffer)
          if (detected === undefined || !detected.mime.startsWith('image/')) throw badRequest('只能传图片')
          if (buffer.length > options.config.maxImageBytes) throw badRequest('参考图太大')
          uploaded.push(await options.jobs.uploadAsset(me.user, buffer, part.filename, part.mimetype))
        } else if (typeof part.value === 'string') {
          fields[part.fieldname] = part.value
        }
      }
      if (uploaded.length === 0) throw badRequest('至少传 1 张图')
      const n = count(fields.n)
      const formatValue = format(fields.response_format)
      if (options.jobs.activeCount(me.user) + n > 5) throw new AppError(429, 'queue_full', '最多同时排 5 个任务，等一个跑完再交')
      const body: Record<string, unknown> = { ...fields, reference_asset_ids: uploaded.map((asset) => asset.id), model: fields.model ?? 'minimax-h3-image' }
      const jobs: GenJob[] = []
      for (let index = 0; index < n; index += 1) jobs.push(await options.jobs.submit('image', body, me.user))
      const job = jobs[0]!
      style(options, reply, job)
      if (String(request.headers.prefer ?? '').includes('respond-async')) {
        reply.code(202)
        return jobs.length === 1 ? job : { jobs: jobs.map((entry) => entry.id), job_id: job.id }
      }
      const done: GenJob[] = []
      for (const entry of jobs) done.push(await waitFor(request, reply, options, entry.id, me.user))
      return respond(options, done, formatValue, seedOf(fields.seed))
    } catch (error) {
      for (const asset of uploaded) {
        if (options.db.assetReferenced(asset.id)) continue
        const row = options.db.asset(asset.id)
        if (row !== undefined) await options.assets.remove(row).catch(() => undefined)
      }
      throw error
    }
  })

  app.get<{ Params: { id: string } }>('/v1/jobs/:id', async (request) => {
    const me = options.auth.identify(request)
    const job = options.db.job(request.params.id)
    if (job === undefined || job.user_id !== me.user) throw notFound('任务')
    return jobView(options, job)
  })
}

function jobView(options: OpenAIOptions, job: JobRow): GenJob {
  return options.jobs.view(job, job.user_id)
}

import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

import type { FastifyInstance, FastifyRequest } from 'fastify'

import type { DispatchSnapshot } from '../dispatch.js'
import type { JobsService } from '../jobs.js'

export interface InternalOptions {
  webhookSecret?: string | undefined
  jobs: JobsService
}

function same(a: string, b: string): boolean {
  return timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest())
}

export function registerInternal(app: FastifyInstance, options: InternalOptions): void {
  app.post('/internal/webhooks/dispatch', async (request: FastifyRequest, reply) => {
    if (options.webhookSecret === undefined) {
      reply.code(503)
      return { error: { code: 'unavailable', message: '没有配置 WEBHOOK_SECRET' } }
    }
    const given = request.headers['x-dispatch-signature']
    const raw = (request as FastifyRequest & { rawBody?: string }).rawBody ?? ''
    const expected = `sha256=${createHmac('sha256', options.webhookSecret).update(raw).digest('hex')}`
    if (typeof given !== 'string' || !same(given, expected)) {
      reply.code(401)
      return { error: { code: 'unauthorized', message: '签名不对' } }
    }
    const body = (request.body ?? {}) as Partial<DispatchSnapshot> & { jobId?: string }
    const id = body.jobId ?? body.id
    if (typeof id !== 'string' || typeof body.status !== 'string') {
      reply.code(422)
      return { error: { code: 'invalid_request', message: '缺 jobId 或 status' } }
    }
    await options.jobs.applyWebhook(id, {
      id,
      status: body.status,
      queuePosition: body.queuePosition ?? null,
      progress: body.progress ?? null,
      error: body.error ?? null,
      artifacts: body.artifacts ?? []
    })
    return { ok: true }
  })
}

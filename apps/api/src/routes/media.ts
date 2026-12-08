import type { FastifyInstance } from 'fastify'

import type { Auth } from '../auth.js'
import type { Config } from '../config.js'
import type { JobsService } from '../jobs.js'

export interface MediaOptions {
  auth: Auth
  config: Config
  jobs: JobsService
}

export function registerMedia(app: FastifyInstance, options: MediaOptions): void {
  for (const [kind, route] of [['video', 'videos/generations'], ['music', 'music/generations'], ['upscale', 'upscale']] as const) {
    app.post(`/v1/${route}`, async (request, reply) => {
      const me = options.auth.identify(request)
      const job = await options.jobs.submit(kind, (request.body ?? {}) as Record<string, unknown>, me.user)
      reply.header('location', `${options.config.publicBaseUrl}/api/jobs/${job.id}`)
      reply.code(202)
      return job
    })
  }
}

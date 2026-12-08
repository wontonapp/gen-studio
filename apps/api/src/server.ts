import path from 'node:path'

import Fastify, { type FastifyError, type FastifyInstance } from 'fastify'
import multipart from '@fastify/multipart'

import { Assets } from './assets.js'
import { Auth } from './auth.js'
import { loadConfig, type Config } from './config.js'
import { Db } from './db.js'
import { Dispatch } from './dispatch.js'
import { AppError, errorBody } from './errors.js'
import { JobsService } from './jobs.js'
import { registerApi } from './routes/api.js'
import { registerInternal } from './routes/internal.js'
import { registerMedia } from './routes/media.js'
import { registerOpenAI } from './routes/openai.js'

export interface Studio {
  app: FastifyInstance
  db: Db
  jobs: JobsService
  jobsResume: () => Promise<void>
}

export function create(config: Config): Studio {
  const app = Fastify({ logger: process.env.NODE_ENV === 'production' ? { level: 'info' } : false, bodyLimit: 2 * 1024 * 1024, forceCloseConnections: true })
  const db = new Db(path.join(config.dataDir, 'studio.db'))
  const assets = new Assets(config, db)
  const auth = new Auth(config)
  const dispatch = new Dispatch(config)
  const jobs = new JobsService(config, db, assets, dispatch)

  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    const raw = String(body)
    ;(request as typeof request & { rawBody: string }).rawBody = raw
    try {
      done(null, JSON.parse(raw))
    } catch {
      done(new AppError(400, 'invalid_json', '请求体不是合法 JSON'), undefined)
    }
  })
  app.register(multipart, { limits: { fileSize: config.maxMediaBytes, files: 20, fields: 40 } })

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const isOpenAI = request.url.startsWith('/v1/')
    if (error instanceof AppError) {
      reply.code(error.status)
      return errorBody(error, isOpenAI)
    }
    const code = (error as { code?: string }).code
    if (code === 'FST_REQ_FILE_TOO_LARGE') {
      reply.code(413)
      const tooBig = new AppError(413, 'invalid_params', `文件太大，上限 ${Math.round(config.maxMediaBytes / 1024 / 1024)} MB`)
      return errorBody(tooBig, isOpenAI)
    }
    if (code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' || code === 'FST_ERR_CTP_BODY_TOO_LARGE' || code === 'FST_INVALID_MULTIPART_CONTENT_TYPE') {
      reply.code(415)
      return errorBody(new AppError(415, 'invalid_params', '请求格式或大小不对'), isOpenAI)
    }
    if (error.validation !== undefined) {
      reply.code(422)
      return errorBody(new AppError(422, 'invalid_params', error.message), isOpenAI)
    }
    request.log.error(error)
    reply.code(500)
    return errorBody(new AppError(500, 'server_error', '服务器内部错误'), isOpenAI)
  })

  app.get('/healthz', async () => ({ ok: true }))

  registerApi(app, { auth, assets, db, jobs, authMode: config.authMode })
  registerOpenAI(app, { auth, assets, config, db, jobs })
  registerMedia(app, { auth, config, jobs })
  registerInternal(app, { webhookSecret: config.webhookSecret, jobs })

  void jobs.resume().catch(() => undefined)
  void jobs.sweep().catch(() => undefined)
  const sweeper = setInterval(() => void jobs.sweep().catch(() => undefined), 3_600_000)
  sweeper.unref()
  app.addHook('onClose', async () => {
    clearInterval(sweeper)
    jobs.stopAll()
    db.close()
  })
  return { app, db, jobs, jobsResume: () => jobs.resume() }
}

async function main(): Promise<void> {
  const config = loadConfig()
  const studio = create(config)
  const stop = async (): Promise<void> => {
    await studio.app.close()
    process.exit(0)
  }
  process.on('SIGTERM', () => void stop())
  process.on('SIGINT', () => void stop())
  await studio.app.listen({ port: config.port, host: config.host })
}

if (process.argv[1] !== undefined && import.meta.url === `file://${path.resolve(process.argv[1])}`) {
  main().catch((error: unknown) => {
    console.error(error)
    process.exit(1)
  })
}

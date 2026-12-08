import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'

import type { FastifyInstance } from 'fastify'

import type { Config } from '../../src/config.js'
import { create, type Studio } from '../../src/server.js'
import { API_TOKEN, WEBHOOK_SECRET, startDispatch } from './dispatch.js'

export const ALICE = 'alice-token-123456'
export const BOB = 'bob-token-1234567'
export const SERVICE = 'service-token-1234567'

export interface Harness {
  app: FastifyInstance
  studio: Studio
  config: Config
  base: string
  token: string
  serviceToken: string
  close: () => Promise<void>
}

export async function setup(options: { worker?: boolean; failMode?: string; jobSec?: number } = {}): Promise<Harness> {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'gen-studio-test-'))
  const dispatch = await startDispatch(options)
  const config: Config = {
    port: 0,
    host: '127.0.0.1',
    dataDir,
    authMode: 'token',
    tokens: [
      { token: ALICE, user: 'alice' },
      { token: BOB, user: 'bob' }
    ],
    serviceTokens: [{ token: SERVICE, user: 'service' }],
    publicBaseUrl: 'http://127.0.0.1:0',
    internalBaseUrl: 'http://127.0.0.1:0',
    dispatchUrl: dispatch.url,
    dispatchToken: API_TOKEN,
    webhookSecret: WEBHOOK_SECRET,
    signSecret: 'sign-secret-for-tests-12345678',
    maxImageBytes: 5 * 1024 * 1024,
    maxMediaBytes: 20 * 1024 * 1024,
    retentionDays: 14,
    ffmpeg: process.env.FFMPEG ?? 'ffmpeg',
    ffprobe: process.env.FFPROBE ?? 'ffprobe',
    dispatchStatusTtlMs: 50
  }
  const studio = create(config)
  await studio.app.listen({ port: 0, host: '127.0.0.1' })
  const address = studio.app.server.address()
  if (address === null || typeof address === 'string') throw new Error('api 没起来')
  config.publicBaseUrl = `http://127.0.0.1:${address.port}`
  config.internalBaseUrl = config.publicBaseUrl
  const base = `http://127.0.0.1:${address.port}`
  return {
    app: studio.app,
    studio,
    config,
    base,
    token: ALICE,
    serviceToken: SERVICE,
    close: async () => {
      await studio.app.close()
      await dispatch.close()
      await rm(dataDir, { recursive: true, force: true })
    }
  }
}

export async function fixture(name: string): Promise<Buffer> {
  return readFile(path.join(import.meta.dirname, '..', 'fixtures', name))
}

export function auth(token = ALICE, user?: string): Record<string, string> {
  return { authorization: `Bearer ${token}`, ...(user === undefined ? {} : { 'x-on-behalf-of': user }) }
}

export function serviceAuth(user: string): Record<string, string> {
  return auth(SERVICE, user)
}

export async function json(harness: Harness, method: string, pathname: string, body?: unknown, headers: Record<string, string> = auth()): Promise<Response> {
  return fetch(`${harness.base}${pathname}`, {
    method,
    ...(body === undefined ? { headers } : { headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(30_000)
  })
}

export async function upload(harness: Harness, pathname: string, fields: Record<string, string>, files: { field: string; name: string; bytes: Buffer }[], headers: Record<string, string> = auth()): Promise<Response> {
  const form = new FormData()
  for (const [key, value] of Object.entries(fields)) form.append(key, value)
  for (const file of files) form.append(file.field, new Blob([new Uint8Array(file.bytes)]), file.name)
  return fetch(`${harness.base}${pathname}`, { method: 'POST', headers, body: form, signal: AbortSignal.timeout(30_000) })
}

export async function waitStatus(harness: Harness, id: string, statuses: string[], timeoutMs = 20_000): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const response = await json(harness, 'GET', `/api/jobs/${id}`)
    if (response.status === 200) {
      const job = (await response.json()) as Record<string, unknown>
      if (statuses.includes(String(job.status))) return job
    }
    if (Date.now() > deadline) throw new Error(`等 ${id} 到 ${statuses.join('/')} 超时`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** SSE lines from one job until a terminal status arrives. */
export async function readEvents(harness: Harness, id: string, until: string, timeoutMs = 20_000): Promise<Record<string, unknown>[]> {
  const response = await fetch(`${harness.base}/api/jobs/${id}/events?token=${harness.token}`, { signal: AbortSignal.timeout(timeoutMs) })
  if (response.status !== 200 || response.body === null) throw new Error(`SSE 连不上：${response.status}`)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  const events: Record<string, unknown>[] = []
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return events
    buffer += decoder.decode(value, { stream: true })
    for (;;) {
      const split = buffer.indexOf('\n\n')
      if (split === -1) break
      const chunk = buffer.slice(0, split)
      buffer = buffer.slice(split + 2)
      const line = chunk.split('\n').find((entry) => entry.startsWith('data: '))
      if (line === undefined) continue
      const event = JSON.parse(line.slice(6)) as Record<string, unknown>
      events.push(event)
      if (event.status === until) {
        await reader.cancel()
        return events
      }
    }
  }
}

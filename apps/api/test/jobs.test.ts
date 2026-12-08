import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'

import { create } from '../src/server.js'
import { auth, fixture, json, readEvents, serviceAuth, setup, upload, waitStatus } from './support/harness.js'

async function asset(harness: Awaited<ReturnType<typeof setup>>): Promise<string> {
  const response = await upload(harness, '/api/assets', {}, [{ field: 'file', name: 'frame.png', bytes: await fixture('img.png') }])
  assert.equal(response.status, 200)
  return ((await response.json()) as { assetId: string }).assetId
}

test('异步任务走真调度器：排队、进度、产物下载', async (t) => {
  const harness = await setup()
  t.after(harness.close)
  const response = await json(harness, 'POST', '/v1/videos/generations', { model: 'minimax-h3-fl2va', prompt: '挥手的猫', first_frame_asset_id: await asset(harness), duration_sec: 3 })
  assert.equal(response.status, 202)
  const created = (await response.json()) as { id: string; status: string; queuePosition?: number }
  assert.equal(created.status, 'queued')
  const events = await readEvents(harness, created.id, 'succeeded')
  assert.equal(events[0]?.status, 'queued')
  const last = events.at(-1)!
  assert.equal(last.status, 'succeeded')
  const outputs = last.outputs as { assetId: string; url: string; mime: string }[]
  assert.equal(outputs.length, 1)
  assert.equal(outputs[0]!.mime, 'text/plain')
  const file = await fetch(`${harness.base}${outputs[0]!.url}`)
  assert.equal(file.status, 200)
  assert.match(await file.text(), /job=/)
})

test('取消走真调度器并落到 cancelled', async (t) => {
  const harness = await setup({ jobSec: 20 })
  t.after(harness.close)
  const response = await json(harness, 'POST', '/v1/images/generations', { prompt: 'x' }, { ...auth(), prefer: 'respond-async' })
  const job = (await response.json()) as { id: string }
  await waitStatus(harness, job.id, ['running'])
  const cancel = await json(harness, 'POST', `/api/jobs/${job.id}/cancel`)
  assert.equal(cancel.status, 200)
  const done = await waitStatus(harness, job.id, ['cancelled'])
  assert.equal(done.status, 'cancelled')
})

test('普通令牌不能带 X-On-Behalf-Of，服务令牌可以', async (t) => {
  const harness = await setup()
  t.after(harness.close)
  const delegated = await json(harness, 'POST', '/v1/images/generations', { prompt: 'bob 的图' }, { ...auth(undefined, undefined), ...auth(harness.token, 'bob'), prefer: 'respond-async' })
  assert.equal(delegated.status, 403)
  const asBob = await json(harness, 'POST', '/v1/images/generations', { prompt: 'bob 的图' }, { ...serviceAuth('bob'), prefer: 'respond-async' })
  assert.equal(asBob.status, 202)
  const job = (await asBob.json()) as { id: string }
  assert.equal((await json(harness, 'GET', `/api/jobs/${job.id}`)).status, 403)
  assert.equal((await json(harness, 'GET', `/api/jobs/${job.id}`, undefined, serviceAuth('bob'))).status, 200)
  assert.equal((await json(harness, 'DELETE', `/api/jobs/${job.id}`)).status, 403)
  assert.equal((await json(harness, 'DELETE', `/api/jobs/${job.id}`, undefined, serviceAuth('bob'))).status, 204)
})

test('每人同时最多 5 个任务', async (t) => {
  const harness = await setup({ worker: false })
  t.after(harness.close)
  for (let index = 0; index < 5; index += 1) {
    const response = await json(harness, 'POST', '/v1/images/generations', { prompt: `图 ${index}` }, { ...auth(), prefer: 'respond-async' })
    assert.equal(response.status, 202)
  }
  const sixth = await json(harness, 'POST', '/v1/images/generations', { prompt: '第六张' }, { ...auth(), prefer: 'respond-async' })
  assert.equal(sixth.status, 429)
})

test('失败原因对外用固定人话，不带上游原文', async (t) => {
  const harness = await setup({ failMode: 'invalid_input' })
  t.after(harness.close)
  const response = await json(harness, 'POST', '/v1/images/generations', { prompt: 'x' }, { ...auth(), prefer: 'respond-async' })
  const job = (await response.json()) as { id: string }
  const done = await waitStatus(harness, job.id, ['failed'], 30_000)
  const error = done.error as { code: string; message: string }
  assert.equal(error.code, 'invalid_params')
  assert.ok(error.message !== '')
  assert.doesNotMatch(error.message, /模拟|FAKE|traceback|\/app\//i)
})

test('重启后接着看活跃任务，最终能完成', async (t) => {
  const harness = await setup({ jobSec: 2 })
  t.after(harness.close)
  const response = await json(harness, 'POST', '/v1/images/generations', { prompt: '重启' }, { ...auth(), prefer: 'respond-async' })
  const job = (await response.json()) as { id: string }
  await waitStatus(harness, job.id, ['running'])
  await harness.app.close()
  const next = create(harness.config)
  harness.app = next.app
  await next.app.listen({ port: 0, host: '127.0.0.1' })
  const address = next.app.server.address()
  if (address === null || typeof address === 'string') throw new Error('第二个实例没起来')
  harness.base = `http://127.0.0.1:${address.port}`
  harness.studio = next
  const done = await waitStatus(harness, job.id, ['succeeded'], 30_000)
  assert.equal(done.status, 'succeeded')
})

test('终态不会被晚到的 running 快照改回去', async (t) => {
  const harness = await setup()
  t.after(harness.close)
  const response = await json(harness, 'POST', '/v1/images/generations', { prompt: 'x' }, { ...auth(), prefer: 'respond-async' })
  const job = (await response.json()) as { id: string }
  await waitStatus(harness, job.id, ['succeeded'])
  const row = harness.studio.db.job(job.id)!
  harness.studio.db.updateActive(job.id, { status: 'running', progress: 0.2 })
  assert.equal(harness.studio.db.job(job.id)!.status, 'succeeded')
  assert.equal(row.status, 'succeeded')
})

test('删掉任务 A 不会删掉任务 B 还在引用的产物', async (t) => {
  const harness = await setup()
  t.after(harness.close)
  const first = await json(harness, 'POST', '/v1/images/generations', { prompt: 'A' }, { ...auth(), prefer: 'respond-async' })
  const a = (await first.json()) as { id: string }
  const done = await waitStatus(harness, a.id, ['succeeded'])
  const output = (done.outputs as { assetId: string }[])[0]!
  harness.studio.db.raw.prepare("UPDATE assets SET mime = 'image/png' WHERE id = ?").run(output.assetId)
  const second = await json(harness, 'POST', '/v1/images/generations', { prompt: 'B', reference_asset_ids: [output.assetId] }, { ...auth(), prefer: 'respond-async' })
  const b = (await second.json()) as { id: string; inputs: { assetId: string }[] }
  assert.equal(b.inputs[0]!.assetId, output.assetId)
  assert.equal((await json(harness, 'DELETE', `/api/jobs/${a.id}`)).status, 204)
  assert.equal((await fetch(`${harness.base}/api/assets/${output.assetId}?exp=1&sig=x`)).status, 403)
  const assetView = await fetch(`${harness.base}/api/assets/${output.assetId}`, { headers: auth() })
  assert.equal(assetView.status, 200)
})

test('webhook 校验 HMAC，接受合法签名', async (t) => {
  const harness = await setup({ worker: false })
  t.after(harness.close)
  const body = JSON.stringify({ jobId: 'job_whatever', status: 'failed', error: { code: 'model_error', message: 'x' } })
  const bad = await fetch(`${harness.base}/internal/webhooks/dispatch`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-dispatch-signature': 'sha256=00' }, body })
  assert.equal(bad.status, 401)
  const signature = createHmac('sha256', harness.config.webhookSecret!).update(body).digest('hex')
  const ok = await fetch(`${harness.base}/internal/webhooks/dispatch`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-dispatch-signature': `sha256=${signature}` }, body })
  assert.equal(ok.status, 200)
})

test('重启时提交到一半的任务直接失败，不占配额', async (t) => {
  const harness = await setup({ worker: false })
  t.after(harness.close)
  const id = 'job_orphan' + Date.now()
  harness.studio.db.insertJob({ id, userId: 'alice', kind: 'image', model: 'minimax-h3-image', params: '{}', priority: 'normal', createdAt: Date.now() })
  await harness.studio.jobs.resume()
  assert.equal(harness.studio.db.job(id)!.status, 'failed')
  assert.equal(harness.studio.db.activeCount('alice'), 0)
})

async function signedWebhook(harness: Awaited<ReturnType<typeof setup>>, body: object): Promise<Response> {
  const raw = JSON.stringify(body)
  const signature = createHmac('sha256', harness.config.webhookSecret!).update(raw).digest('hex')
  return fetch(`${harness.base}/internal/webhooks/dispatch`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-dispatch-signature': `sha256=${signature}` }, body: raw })
}

test('签名 webhook 落终态，晚到的 running 不改回去', async (t) => {
  const harness = await setup({ jobSec: 20 })
  t.after(harness.close)
  const response = await json(harness, 'POST', '/v1/images/generations', { prompt: 'webhook' }, { ...auth(), prefer: 'respond-async' })
  const job = (await response.json()) as { id: string }
  await waitStatus(harness, job.id, ['running'])
  const dispatchId = harness.studio.db.job(job.id)!.dispatch_id!
  const failed = await signedWebhook(harness, { jobId: dispatchId, status: 'failed', error: { code: 'content_rejected', message: 'raw' } })
  assert.equal(failed.status, 200)
  const done = await waitStatus(harness, job.id, ['failed'])
  assert.equal((done.error as { code: string }).code, 'content_rejected')
  const late = await signedWebhook(harness, { jobId: dispatchId, status: 'running', progress: { progress: 0.2 } })
  assert.equal(late.status, 200)
  await new Promise((resolve) => setTimeout(resolve, 250))
  assert.equal(harness.studio.db.job(job.id)!.status, 'failed')
})

test('轮询瞬断不误杀，恢复后继续完成', async (t) => {
  const harness = await setup({ jobSec: 3 })
  t.after(harness.close)
  const response = await json(harness, 'POST', '/v1/images/generations', { prompt: '瞬断' }, { ...auth(), prefer: 'respond-async' })
  const job = (await response.json()) as { id: string }
  await waitStatus(harness, job.id, ['running'])
  const real = harness.config.dispatchUrl
  harness.config.dispatchUrl = 'http://127.0.0.1:1'
  await new Promise((resolve) => setTimeout(resolve, 1500))
  assert.notEqual(harness.studio.db.job(job.id)!.status, 'failed')
  harness.config.dispatchUrl = real
  const done = await waitStatus(harness, job.id, ['succeeded'], 30_000)
  assert.equal(done.status, 'succeeded')
})

test('轮询首次读库瞬时失败后继续调度', async (t) => {
  const harness = await setup()
  t.after(harness.close)
  const response = await json(harness, 'POST', '/v1/images/generations', { prompt: '库抖' }, { ...auth(), prefer: 'respond-async' })
  const job = (await response.json()) as { id: string }
  const db = harness.studio.db
  const original = db.job.bind(db)
  let armed = false
  db.job = (id: string) => {
    if (armed) {
      armed = false
      throw new Error('SQLITE_BUSY')
    }
    return original(id)
  }
  armed = true
  const done = await waitStatus(harness, job.id, ['succeeded'], 30_000)
  assert.equal(done.status, 'succeeded')
})

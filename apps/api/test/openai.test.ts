import assert from 'node:assert/strict'
import test from 'node:test'

import { auth, fixture, json, setup, upload } from './support/harness.js'

test('鉴权：无令牌 401，令牌错 401，令牌对放行', async (t) => {
  const harness = await setup({ worker: false })
  t.after(harness.close)
  assert.equal((await json(harness, 'GET', '/api/models', undefined, {})).status, 401)
  assert.equal((await json(harness, 'GET', '/api/models', undefined, auth('wrong-token-000'))).status, 401)
  assert.equal((await json(harness, 'GET', '/api/models')).status, 200)
  assert.equal((await fetch(`${harness.base}/api/models?token=${encodeURIComponent(harness.token)}`)).status, 401)
})

test('模型列表反映 worker 在线状态', async (t) => {
  const harness = await setup()
  t.after(harness.close)
  const response = await json(harness, 'GET', '/api/models')
  const body = (await response.json()) as { models: { id: string; available: boolean }[] }
  assert.equal(body.models.find((model) => model.id === 'minimax-h3-image')?.available, true)
})

test('同步图片返回绝对签名链接，支持 Range', async (t) => {
  const harness = await setup()
  t.after(harness.close)
  const response = await json(harness, 'POST', '/v1/images/generations', { prompt: '雨后的橘猫', size: '512x512', seed: 7 })
  assert.equal(response.status, 200)
  const body = (await response.json()) as { data: { url: string; asset_id: string }[] }
  assert.equal(body.data.length, 1)
  assert.ok(body.data[0]!.url.startsWith(`${harness.base}/api/assets/`))
  const asset = await fetch(body.data[0]!.url)
  assert.equal(asset.status, 200)
  assert.equal(asset.headers.get('content-type'), 'text/plain')
  const ranged = await fetch(body.data[0]!.url, { headers: { range: 'bytes=0-7' } })
  assert.equal(ranged.status, 206)
  assert.equal((await ranged.arrayBuffer()).byteLength, 8)
})

test('b64_json 与非法 response_format', async (t) => {
  const harness = await setup()
  t.after(harness.close)
  const response = await json(harness, 'POST', '/v1/images/generations', { prompt: '山', response_format: 'b64_json' })
  assert.equal(response.status, 200)
  const body = (await response.json()) as { data: { b64_json: string }[] }
  assert.match(Buffer.from(body.data[0]!.b64_json, 'base64').toString(), /job=/)
  const bad = await json(harness, 'POST', '/v1/images/generations', { prompt: '山', response_format: 'base64' })
  assert.equal(bad.status, 422)
})

test('参考图编辑走 multipart，n 生效', async (t) => {
  const harness = await setup()
  t.after(harness.close)
  const response = await upload(harness, '/v1/images/edits', { prompt: '把背景换成海边', size: '512x512', n: '2' }, [{ field: 'image[]', name: 'cat.png', bytes: await fixture('img.png') }])
  assert.equal(response.status, 200)
  const body = (await response.json()) as { data: { asset_id: string }[] }
  assert.equal(body.data.length, 2)
  const asset = await fetch(`${harness.base}/api/assets/${body.data[0]!.asset_id}`, { headers: auth() })
  assert.equal(asset.status, 200)
})

test('edits 非 multipart 返 415，非图片不落盘', async (t) => {
  const harness = await setup({ worker: false })
  t.after(harness.close)
  const jsonRequest = await json(harness, 'POST', '/v1/images/edits', { prompt: 'x' })
  assert.equal(jsonRequest.status, 415)
  const before = (harness.studio.db.raw.prepare('SELECT COUNT(*) AS n FROM assets').get() as { n: number }).n
  const bad = await upload(harness, '/v1/images/edits', { prompt: 'x' }, [{ field: 'image', name: 'x.mp4', bytes: Buffer.concat([Buffer.from('00 00 00 18 66 74 79 70 6d 70 34 32', 'hex')]) }])
  assert.equal(bad.status, 422)
  const after = (harness.studio.db.raw.prepare('SELECT COUNT(*) AS n FROM assets').get() as { n: number }).n
  assert.equal(after, before)
})

test('参数不对给出 invalid_params', async (t) => {
  const harness = await setup({ worker: false })
  t.after(harness.close)
  const noPrompt = await json(harness, 'POST', '/v1/images/generations', {})
  assert.equal(noPrompt.status, 422)
  assert.equal(((await noPrompt.json()) as { error: { code: string } }).error.code, 'invalid_params')
  const badSize = await json(harness, 'POST', '/v1/images/generations', { prompt: 'x', size: '100x100' })
  assert.equal(badSize.status, 422)
  const tooMany = await json(harness, 'POST', '/v1/images/generations', { prompt: 'x', n: 9 })
  assert.equal(tooMany.status, 422)
})

test('没有 worker 也能排队，任务保持 queued', async (t) => {
  const harness = await setup({ worker: false })
  t.after(harness.close)
  const response = await json(harness, 'POST', '/v1/images/generations', { prompt: 'x' }, { ...auth(), prefer: 'respond-async' })
  assert.equal(response.status, 202)
  assert.equal(((await response.json()) as { status: string }).status, 'queued')
})

test('调度器挂掉返回 upstream_error', async (t) => {
  const harness = await setup({ worker: false })
  t.after(harness.close)
  harness.config.dispatchUrl = 'http://127.0.0.1:1'
  const response = await json(harness, 'POST', '/v1/images/generations', { prompt: 'x' })
  assert.equal(response.status, 502)
  assert.equal(((await response.json()) as { error: { code: string } }).error.code, 'upstream_error')
})

test('edits 提交后等待失败，参考图仍被任务引用可读', async (t) => {
  const harness = await setup({ failMode: 'runner_crashed' })
  t.after(harness.close)
  const response = await upload(harness, '/v1/images/edits', { prompt: '失败也要留图' }, [{ field: 'image[]', name: 'keep.png', bytes: await fixture('img.png') }])
  assert.equal(response.status, 502)
  const assets = harness.studio.db.raw.prepare("SELECT * FROM assets WHERE user_id = 'alice'").all() as { id: string }[]
  assert.equal(assets.length, 1)
  const asset = assets[0]!
  assert.equal(harness.studio.db.assetReferenced(asset.id), true)
  const read = await fetch(`${harness.base}/api/assets/${asset.id}`, { headers: auth() })
  assert.equal(read.status, 200)
})

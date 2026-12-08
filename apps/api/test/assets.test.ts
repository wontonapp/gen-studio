import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import test from 'node:test'

import { auth, fixture, json, readEvents, setup, upload } from './support/harness.js'

test('上传、回读与签名链接', async (t) => {
  const harness = await setup()
  t.after(harness.close)
  const response = await upload(harness, '/api/assets', {}, [{ field: 'file', name: '猫图.png', bytes: await fixture('img.png') }])
  assert.equal(response.status, 200)
  const asset = (await response.json()) as { assetId: string; url: string; mime: string; width: number }
  assert.equal(asset.mime, 'image/png')
  assert.equal(asset.width, 512)
  const read = await fetch(`${harness.base}/api/assets/${asset.assetId}`, { headers: auth() })
  assert.equal(read.status, 200)
  assert.equal(read.headers.get('x-content-type-options'), 'nosniff')
  assert.equal((await fetch(`${harness.base}${asset.url}`)).status, 200)
})

test('签名错了或过期都拒', async (t) => {
  const harness = await setup()
  t.after(harness.close)
  const response = await upload(harness, '/api/assets', {}, [{ field: 'file', name: 'a.png', bytes: await fixture('img.png') }])
  const asset = (await response.json()) as { assetId: string; url: string }
  const tampered = asset.url.replace(/sig=..../, 'sig=aaaa')
  assert.equal((await fetch(`${harness.base}${tampered}`)).status, 403)
  const exp = Math.floor(Date.now() / 1000) - 10
  const sig = createHmac('sha256', harness.config.signSecret).update(`${asset.assetId}:${exp}`).digest('base64url').slice(0, 32)
  const expired = await fetch(`${harness.base}/api/assets/${asset.assetId}?exp=${exp}&sig=${sig}`)
  assert.equal(expired.status, 403)
  assert.equal(((await expired.json()) as { error: { code: string } }).error.code, 'url_expired')
})

test('认不出内容或文件太大都拒', async (t) => {
  const harness = await setup()
  t.after(harness.close)
  const text = await upload(harness, '/api/assets', {}, [{ field: 'file', name: 'note.png', bytes: Buffer.from([0x00, 0x01, 0x02, 0x03]) }])
  assert.equal(text.status, 422)
  const huge = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(6 * 1024 * 1024)])
  const big = await upload(harness, '/api/assets', {}, [{ field: 'file', name: 'big.png', bytes: huge }])
  assert.equal(big.status, 422)
})

test('历史可按类型和提示词筛，删除任务会删产物', async (t) => {
  const harness = await setup()
  t.after(harness.close)
  const one = await json(harness, 'POST', '/v1/images/generations', { prompt: '橘色的猫' })
  assert.equal(one.status, 200)
  const firstJob = ((await one.json()) as { job_id: string }).job_id
  const two = await json(harness, 'POST', '/v1/images/generations', { prompt: '蓝色的山' })
  assert.equal(two.status, 200)

  const search = await json(harness, 'GET', `/api/jobs?q=${encodeURIComponent('橘色')}`)
  const found = (await search.json()) as { jobs: { id: string; params: { prompt: string } }[] }
  assert.equal(found.jobs.length, 1)
  assert.equal(found.jobs[0]!.params.prompt, '橘色的猫')

  const byKind = await json(harness, 'GET', '/api/jobs?kind=video')
  assert.deepEqual(((await byKind.json()) as { jobs: unknown[] }).jobs, [])

  const detail = await json(harness, 'GET', `/api/jobs/${firstJob}`)
  const output = ((await detail.json()) as { outputs: { assetId: string; url: string }[] }).outputs[0]!
  assert.equal((await fetch(`${harness.base}${output.url}`)).status, 200)
  assert.equal((await json(harness, 'DELETE', `/api/jobs/${firstJob}`)).status, 204)
  assert.equal((await fetch(`${harness.base}${output.url}`)).status, 404)
  assert.equal((await json(harness, 'GET', `/api/jobs/${firstJob}`)).status, 404)
})

test('列表分页游标随结果返回', async (t) => {
  const harness = await setup()
  t.after(harness.close)
  for (let index = 0; index < 3; index += 1) {
    const response = await json(harness, 'POST', '/v1/images/generations', { prompt: `第 ${index} 张` })
    assert.equal(response.status, 200)
  }
  const page = await json(harness, 'GET', '/api/jobs?limit=2')
  const body = (await page.json()) as { jobs: { createdAt: number }[]; nextBefore: number | null }
  assert.equal(body.jobs.length, 2)
  assert.equal(typeof body.nextBefore, 'number')
  const next = await json(harness, 'GET', `/api/jobs?limit=2&before=${body.nextBefore}`)
  const second = (await next.json()) as { jobs: unknown[] }
  assert.equal(second.jobs.length, 1)
})

test('轮询同一任务不会重复播报', async (t) => {
  const harness = await setup()
  t.after(harness.close)
  const response = await json(harness, 'POST', '/v1/images/generations', { prompt: 'x' }, { ...auth(), prefer: 'respond-async' })
  const job = (await response.json()) as { id: string }
  const events = await readEvents(harness, job.id, 'succeeded')
  const done = events.at(-1)!
  assert.equal(done.progress, 1)
  assert.equal(done.finishedAt !== undefined, true)
  let duplicate = 0
  for (let index = 1; index < events.length; index += 1) {
    const previous = events[index - 1]!
    const current = events[index]!
    if (previous.status === current.status && previous.progress === current.progress) duplicate += 1
  }
  assert.equal(duplicate, 0)
})

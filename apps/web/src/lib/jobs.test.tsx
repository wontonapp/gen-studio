import { describe, expect, test } from 'vitest'

import { mergeJob } from './jobs'
import type { GenJob } from './types'

function job(overrides: Partial<GenJob>): GenJob {
  return {
    id: 'job_1',
    kind: 'image',
    model: 'minimax-h3-image',
    status: 'running',
    progress: 0.4,
    params: { prompt: 'x' },
    inputs: [],
    outputs: [],
    createdAt: 1,
    ...overrides
  }
}

describe('mergeJob', () => {
  test('终态不会被晚到的活跃状态覆盖', () => {
    const done = job({ status: 'succeeded', progress: 1, outputs: [{ assetId: 'a1', url: '/old', mime: 'image/png', bytes: 1 }] })
    expect(mergeJob(done, job({ status: 'cancelling' })).status).toBe('succeeded')
    expect(mergeJob(done, job({ status: 'running', progress: 0.2 })).status).toBe('succeeded')
  })

  test('活跃状态按顺序和进度单调前进', () => {
    const running = job({ status: 'running', progress: 0.6 })
    const merged = mergeJob(running, job({ status: 'queued', progress: 0 }))
    expect(merged.status).toBe('running')
    expect(merged.progress).toBe(0.6)
    expect(mergeJob(running, job({ status: 'uploading', progress: 0.9 })).status).toBe('uploading')
  })

  test('同一产物的未过期签名链接继续沿用', () => {
    const future = Math.floor(Date.now() / 1000) + 3600
    const done = job({ status: 'succeeded', outputs: [{ assetId: 'a1', url: `/api/a?exp=${future}&sig=old`, mime: 'image/png', bytes: 1 }] })
    const next = job({ status: 'succeeded', outputs: [{ assetId: 'a1', url: `/api/a?exp=${future + 20}&sig=new`, mime: 'image/png', bytes: 1 }] })
    expect(mergeJob(done, next).outputs[0]!.url).toContain('sig=old')
  })
})

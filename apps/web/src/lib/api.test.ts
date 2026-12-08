import { describe, expect, test, vi } from 'vitest'

import { ApiError, api, getToken, humanError, onUnauthorized, setToken } from '@/lib/api'

describe('humanError', () => {
  test('已知错误码换成能照做的人话', () => {
    const quota = humanError(new ApiError(429, 'queue_full', 'quota'))
    expect(quota.message).not.toBe('quota')
    expect(quota.message).toBeTruthy()
    expect(quota.code).toBe('queue_full')
    const offline = humanError(new ApiError(503, 'model_offline', 'no worker'))
    expect(offline.message).not.toBe('no worker')
    expect(offline.message).toBeTruthy()
    const rejected = humanError(new ApiError(422, 'content_rejected', 'sorry'))
    expect(rejected.message).not.toBe('sorry')
    expect(rejected.message).toBeTruthy()
  })

  test('空 invalid_params 有兜底文案', () => {
    expect(humanError(new ApiError(422, 'invalid_params', '')).message).toBeTruthy()
    expect(humanError(new ApiError(422, 'invalid_params', '出错了（422）')).message).not.toContain('出错了')
  })

  test('没见过的错误保留服务端信息', () => {
    const result = humanError(new ApiError(500, 'weird', '服务端说这个不行'))
    expect(result.message).toBe('服务端说这个不行')
    expect(result.code).toBe('weird')
  })
})

describe('token 存取', () => {
  test('写进 localStorage，清掉后为空', () => {
    setToken('abc-token')
    expect(getToken()).toBe('abc-token')
    expect(localStorage.getItem('studio-token')).toBe('abc-token')
    setToken(null)
    expect(getToken()).toBeNull()
    expect(localStorage.getItem('studio-token')).toBeNull()
  })
})

describe('鉴权与资产下载', () => {
  test('401 清掉内存令牌并通知界面', async () => {
    const calls: string[] = []
    const unsubscribe = onUnauthorized(() => calls.push('logout'))
    setToken('expired-token')
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: { code: 'unauthorized', message: 'x' } }), { status: 401 }))
    await expect(api.job('job_1')).rejects.toMatchObject({ status: 401 })
    expect(getToken()).toBeNull()
    expect(calls).toEqual(['logout'])
    fetchMock.mockRestore()
    unsubscribe()
  })

  test('edit 拉参考图带鉴权头，403 时不提交表单', async () => {
    setToken('abc-token')
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: { code: 'url_expired', message: '过期' } }), { status: 403 }))
    await expect(api.edit({}, [{ assetId: 'ast_1', name: 'a.png', url: '/api/assets/ast_1?exp=1&sig=x', mime: 'image/png', bytes: 1 }])).rejects.toMatchObject({ code: 'url_expired' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]!
    expect(String(url)).toContain('/api/assets/ast_1')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer abc-token')
    fetchMock.mockRestore()
  })
})

describe('edit 拉参考图错误', () => {
  const image = { assetId: 'ast_1', name: 'a.png', url: '/api/assets/ast_1?exp=1&sig=x', mime: 'image/png', bytes: 1 }

  test('断网包成 network', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    try {
      await expect(api.edit({}, [image])).rejects.toMatchObject({ status: 0, code: 'network' })
    } finally {
      fetchMock.mockRestore()
    }
  })

  test('401 清令牌', async () => {
    setToken('abc')
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: { code: 'unauthorized' } }), { status: 401 }))
    try {
      await expect(api.edit({}, [image])).rejects.toMatchObject({ status: 401 })
      expect(getToken()).toBeNull()
    } finally {
      fetchMock.mockRestore()
    }
  })
})

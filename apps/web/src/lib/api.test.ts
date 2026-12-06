import { describe, expect, test } from 'vitest'

import { ApiError, getToken, humanError, setToken } from '@/lib/api'

describe('humanError', () => {
  test('已知错误码换成能照做的人话', () => {
    expect(humanError(new ApiError(429, 'queue_full', 'quota')).message).toContain('等一个任务跑完')
    expect(humanError(new ApiError(503, 'model_offline', 'no worker')).message).toContain('没上线')
    expect(humanError(new ApiError(422, 'content_rejected', 'sorry')).message).toContain('换个说法')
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

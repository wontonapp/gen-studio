import { act, renderHook, waitFor } from '@testing-library/react'
import { describe, expect, test, vi } from 'vitest'

import { useConfig } from '@/pages/login'

const { api } = vi.hoisted(() => ({ api: { config: vi.fn() } }))
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, api }
})

describe('useConfig', () => {
  test('重试成功后退出失败态', async () => {
    api.config.mockRejectedValueOnce(new Error('down')).mockResolvedValueOnce({ authMode: 'token' })
    const { result } = renderHook(() => useConfig())
    await waitFor(() => expect(result.current.failed).toBe(true))
    await act(async () => {
      await result.current.reload()
    })
    await waitFor(() => expect(result.current.failed).toBe(false))
    expect(result.current.config?.authMode).toBe('token')
  })
})

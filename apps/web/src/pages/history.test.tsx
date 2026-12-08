import { MemoryRouter } from 'react-router'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { HistoryPage } from '@/pages/history'
import { JobsProvider } from '@/lib/jobs'
import type { GenJob } from '@/lib/types'

const { api } = vi.hoisted(() => ({
  api: {
    jobs: vi.fn(),
    models: vi.fn(),
    config: vi.fn(),
    cancel: vi.fn(),
    remove: vi.fn(),
    job: vi.fn()
  }
}))

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, api }
})

function job(overrides: Partial<GenJob>): GenJob {
  return {
    id: 'job_1',
    kind: 'image',
    model: 'minimax-h3-image',
    status: 'succeeded',
    progress: 1,
    params: { prompt: '橘猫' },
    inputs: [],
    outputs: [{ assetId: 'ast_1', url: '/a', mime: 'image/png', bytes: 1 }],
    createdAt: Date.now(),
    ...overrides
  }
}

function renderPage() {
  return render(
    <MemoryRouter>
      <JobsProvider authMode="token">
        <HistoryPage />
      </JobsProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  api.models.mockResolvedValue({ dispatchOk: true, models: [] })
  api.jobs.mockReset()
})

describe('HistoryPage', () => {
  test('按天分组列出作品', async () => {
    api.jobs.mockResolvedValue({ jobs: [job({}), job({ id: 'job_2', params: { prompt: '雪山' } })], nextBefore: null })
    renderPage()
    expect(await screen.findByText('今天')).toBeInTheDocument()
    expect(screen.getByText('橘猫')).toBeInTheDocument()
    expect(screen.getByText('雪山')).toBeInTheDocument()
  })

  test('空记录给人下一步', async () => {
    api.jobs.mockResolvedValue({ jobs: [], nextBefore: null })
    renderPage()
    expect(await screen.findByText(/还没有作品/)).toBeInTheDocument()
  })

  test('点类型只查那一类，搜作品描述带 q', async () => {
    api.jobs.mockResolvedValue({ jobs: [], nextBefore: null })
    const user = userEvent.setup()
    renderPage()
    await waitFor(() => expect(api.jobs).toHaveBeenCalled())
    await user.click(screen.getByRole('button', { name: '图片' }))
    await waitFor(() => expect(api.jobs).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'image' })))
    await user.type(screen.getByPlaceholderText('搜作品描述'), '猫')
    await waitFor(() => expect(api.jobs).toHaveBeenLastCalledWith(expect.objectContaining({ q: '猫' })))
  })
})

describe('HistoryPage 删除', () => {
  test('删掉的卡片立即消失', async () => {
    api.jobs.mockResolvedValue({ jobs: [job({})], nextBefore: null, nextId: null })
    api.remove.mockResolvedValue(undefined)
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByText('橘猫')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: '更多' }))
    await user.click(screen.getByRole('button', { name: '删除' }))
    await user.click(screen.getByRole('button', { name: '删除' }))
    await waitFor(() => expect(screen.queryByText('橘猫')).not.toBeInTheDocument())
  })
})

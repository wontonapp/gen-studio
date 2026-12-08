import { MemoryRouter } from 'react-router'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { JobCard } from '@/components/job-card'
import { JobsProvider } from '@/lib/jobs'
import type { GenJob } from '@/lib/types'

const { api } = vi.hoisted(() => ({
  api: {
    jobs: vi.fn(),
    models: vi.fn(),
    cancel: vi.fn(),
    remove: vi.fn(),
    job: vi.fn(),
    config: vi.fn(),
    upload: vi.fn()
  }
}))

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, api }
})

function job(overrides: Partial<GenJob> = {}): GenJob {
  return {
    id: 'job_1',
    kind: 'image',
    model: 'minimax-h3-image',
    status: 'queued',
    progress: 0,
    params: { prompt: '橘猫', size: '1024x1024' },
    inputs: [],
    outputs: [],
    createdAt: Date.now(),
    ...overrides
  }
}

function renderCard(entry: GenJob) {
  return render(
    <MemoryRouter>
      <JobsProvider authMode="token">
        <JobCard job={entry} />
      </JobsProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  api.jobs.mockResolvedValue({ jobs: [], nextBefore: null })
  api.models.mockResolvedValue({ dispatchOk: true, models: [] })
  vi.clearAllMocks()
})

describe('JobCard', () => {
  test('排队时显示位次，点取消会请求取消', async () => {
    api.cancel.mockResolvedValue(job({ status: 'cancelled' }))
    const user = userEvent.setup()
    renderCard(job({ queuePosition: 3, estimatedWaitSec: 40 }))
    expect(screen.getByText(/排在第 3 位/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /取消/ }))
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith('job_1'))
  })

  test('生成中显示百分比和进度描述', () => {
    renderCard(job({ status: 'running', progress: 0.62, stageMessage: '采样' }))
    expect(screen.getByText(/62%/)).toBeInTheDocument()
  })

  test('成功后给下载链接，链接带 attachment', async () => {
    renderCard(
      job({
        status: 'succeeded',
        progress: 1,
        outputs: [{ assetId: 'ast_1', url: '/api/assets/ast_1?exp=1&sig=x', mime: 'image/png', bytes: 100 }]
      })
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: '更多' }))
    const download = screen.getByRole('link', { name: /下载/ })
    expect(download.getAttribute('href')).toBe('/api/assets/ast_1?exp=1&sig=x&download=1')
  })

  test('失败时给人话、详情里带错误码', () => {
    renderCard(job({ status: 'failed', error: { code: 'content_rejected', message: '内容被模型拒了' } }))
    expect(screen.getByText('内容被模型拒了')).toBeInTheDocument()
    expect(screen.getByText(/内容被拒/)).toBeInTheDocument()
  })

  test('删除要先确认', async () => {
    api.remove.mockResolvedValue(undefined)
    const user = userEvent.setup()
    renderCard(
      job({
        status: 'succeeded',
        progress: 1,
        outputs: [{ assetId: 'ast_1', url: '/api/assets/ast_1?exp=1&sig=x', mime: 'image/png', bytes: 100 }]
      })
    )
    await user.click(screen.getByRole('button', { name: '更多' }))
    await user.click(screen.getByRole('button', { name: '删除' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('删除这条作品？')
    await user.click(within(dialog).getByRole('button', { name: '删除' }))
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith('job_1'))
  })
})

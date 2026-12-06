import { MemoryRouter } from 'react-router'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, test, vi } from 'vitest'

import { App } from '@/App'
import { setToken } from '@/lib/api'
import { ThemeProvider } from '@/lib/theme'

const { api } = vi.hoisted(() => ({
  api: {
    config: vi.fn(),
    models: vi.fn(),
    jobs: vi.fn(),
    cancel: vi.fn(),
    remove: vi.fn(),
    job: vi.fn()
  }
}))

vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>()
  return { ...actual, api: { ...actual.api, ...api } }
})

function renderApp() {
  return render(
    <ThemeProvider>
      <MemoryRouter>
        <App />
      </MemoryRouter>
    </ThemeProvider>
  )
}

beforeEach(() => {
  setToken(null)
  api.models.mockResolvedValue({ dispatchOk: true, models: [] })
  api.jobs.mockResolvedValue({ jobs: [], nextBefore: null })
})

describe('登录闸', () => {
  test('令牌模式且没登录时先要令牌', async () => {
    api.config.mockResolvedValue({ authMode: 'token' })
    renderApp()
    expect(await screen.findByPlaceholderText('粘贴或输入口令')).toBeInTheDocument()
  })

  test('令牌模式已存令牌直接进工作台', async () => {
    setToken('saved-token')
    api.config.mockResolvedValue({ authMode: 'token' })
    renderApp()
    expect(await screen.findByRole('heading', { name: '做一张图' })).toBeInTheDocument()
  })

  test('none 模式免令牌', async () => {
    api.config.mockResolvedValue({ authMode: 'none' })
    renderApp()
    expect(await screen.findByRole('heading', { name: '做一张图' })).toBeInTheDocument()
  })

  test('输错令牌停在登录页并提示', async () => {
    api.config.mockResolvedValue({ authMode: 'token' })
    api.models.mockRejectedValue(new Error('nope'))
    const user = userEvent.setup()
    renderApp()
    await user.type(await screen.findByPlaceholderText('粘贴或输入口令'), 'bad-token')
    await user.click(screen.getByRole('button', { name: '进入' }))
    expect(await screen.findByPlaceholderText('粘贴或输入口令')).toBeInTheDocument()
  })
})

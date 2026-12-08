import { useState } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, test, vi } from 'vitest'

import { Composer } from '@/components/composer'

function Harness({ promptOptional = false, onSubmit = () => undefined }: { promptOptional?: boolean; onSubmit?: () => void }) {
  const [prompt, setPrompt] = useState('')
  const [, setSubmitted] = useState(0)
  return (
    <Composer
      prompt={prompt}
      onPrompt={setPrompt}
      placeholder="描述画面"
      examples={['橘猫', '雪山']}
      onSubmit={() => { setSubmitted((value) => value + 1); onSubmit() }}
      busy={false}
      disabled={false}
      error={null}
      promptOptional={promptOptional}
      advanced={<span>高级项</span>}
    >
      <span>字段区</span>
    </Composer>
  )
}

describe('Composer', () => {
  test('提示词为空时提交键不可用，点例子会填进去', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    const submit = screen.getByRole('button', { name: /生成/ })
    expect(submit).toBeDisabled()
    await user.click(screen.getByRole('button', { name: '橘猫' }))
    expect(screen.getByPlaceholderText('描述画面')).toHaveValue('橘猫')
    expect(submit).toBeEnabled()
  })

  test('高级区默认收起，点开才出现', async () => {
    const user = userEvent.setup()
    render(<Harness />)
    expect(screen.queryByText('高级项')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: /更多设置/ }))
    expect(screen.getByText('高级项')).toBeInTheDocument()
  })

  test('放大这类可空提示词的页面没字也能交', async () => {
    const user = userEvent.setup()
    render(<Harness promptOptional />)
    const submit = screen.getByRole('button', { name: /生成/ })
    expect(submit).toBeEnabled()
    await user.click(submit)
    expect(submit).toBeEnabled()
  })

  test('有提示词后点生成会走 onSubmit', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn()
    render(<Harness onSubmit={onSubmit} />)
    await user.type(screen.getByPlaceholderText('描述画面'), '橘猫')
    await user.click(screen.getByRole('button', { name: /生成/ }))
    expect(onSubmit).toHaveBeenCalledOnce()
  })
})

describe('错误气泡', () => {
  test('传了错误就显示', () => {
    render(
      <Composer
        prompt=""
        onPrompt={vi.fn()}
        placeholder="x"
        onSubmit={vi.fn()}
        busy={false}
        disabled={false}
        error="模型暂时没上线"
      />
    )
    expect(screen.getByText('模型暂时没上线')).toBeInTheDocument()
  })
})

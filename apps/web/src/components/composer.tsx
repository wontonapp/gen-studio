import { useState, type ReactNode } from 'react'
import { ChevronDown, Sparkles } from './icons'

import { cn } from '@/lib/utils'
import { Button, Spinner } from './button'

export function Composer({
  prompt,
  onPrompt,
  placeholder,
  examples,
  children,
  top,
  advanced,
  onSubmit,
  busy,
  disabled,
  error,
  status,
  onRetry,
  submitLabel = '生成',
  promptOptional = false
}: {
  prompt: string
  onPrompt: (value: string) => void
  placeholder: string
  examples?: string[]
  children?: ReactNode
  top?: ReactNode
  advanced?: ReactNode
  onSubmit: () => void
  busy: boolean
  disabled: boolean
  error: string | null
  status?: string
  onRetry?: () => void
  submitLabel?: string
  promptOptional?: boolean
}) {
  const [openAdvanced, setOpenAdvanced] = useState(false)
  const [openPrompt, setOpenPrompt] = useState(!promptOptional)
  const canSubmit = !busy && !disabled && (prompt.trim() !== '' || promptOptional)

  return (
    <form
      className="space-y-3 rounded-2xl border border-border bg-card p-2.5 shadow-sm sm:p-3"
      onSubmit={(event) => {
        event.preventDefault()
        if (canSubmit) onSubmit()
      }}
    >
      {top}
      {promptOptional && !openPrompt && prompt.trim() === '' ? (
        <button
          type="button"
          onClick={() => setOpenPrompt(true)}
          className="flex h-10 w-full items-center gap-2 rounded-xl px-2.5 text-sm text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <ChevronDown size={15} />
          补充描述（可选）
        </button>
      ) : null}
      {openPrompt ? (
        <div>
          <textarea
            value={prompt}
            onChange={(event) => onPrompt(event.target.value)}
            placeholder={placeholder}
            rows={2}
            maxLength={2000}
            className="field-area min-h-16 border-0 bg-transparent px-1.5 py-0 text-[16px] leading-6 focus-visible:ring-0"
          />
          {prompt === '' && examples !== undefined ? (
            <div className="mt-1 flex flex-wrap gap-1.5">
              {examples.map((example) => (
                <button key={example} type="button" onClick={() => onPrompt(example)} className="chip whitespace-nowrap">
                  {example}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      <div className="space-y-3">{children}</div>

      {advanced !== undefined ? (
        <div>
          <button type="button" onClick={() => setOpenAdvanced((value) => !value)} className="flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground">
            <ChevronDown size={14} className={cn('transition-transform', openAdvanced && 'rotate-180')} />
            更多设置
          </button>
          {openAdvanced ? <div className="mt-2 grid grid-cols-2 gap-3 rounded-xl bg-muted/60 p-3">{advanced}</div> : null}
        </div>
      ) : null}

      {error !== null ? (
        <div className="flex items-start gap-2 px-1 text-[13px] text-destructive">
          <p className="flex-1">{error}</p>
          {onRetry !== undefined ? <button type="button" onClick={onRetry} disabled={!canSubmit} className="shrink-0 underline underline-offset-2 disabled:opacity-50">重试</button> : null}
        </div>
      ) : null}
      <Button type="submit" variant="seal" size="lg" className="w-full" disabled={!canSubmit}>
        {busy ? <Spinner /> : <Sparkles size={16} />}
        {busy ? '提交中' : submitLabel}
      </Button>
      {disabled && !busy ? <p className="pt-0.5 text-center text-xs text-muted-foreground">{status ?? '模型还没准备好，等一下再试'}</p> : null}
    </form>
  )
}

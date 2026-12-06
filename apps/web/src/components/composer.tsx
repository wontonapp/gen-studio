import { useState, type ReactNode } from 'react'
import { ChevronDown, Sparkles } from 'lucide-react'

import { cn } from '@/lib/utils'
import { Button, Spinner } from './button'

export function Composer({
  prompt,
  onPrompt,
  placeholder,
  examples,
  children,
  advanced,
  onSubmit,
  busy,
  disabled,
  error,
  submitLabel = '生成',
  promptOptional = false
}: {
  prompt: string
  onPrompt: (value: string) => void
  placeholder: string
  examples?: string[]
  children?: ReactNode
  advanced?: ReactNode
  onSubmit: () => void
  busy: boolean
  disabled: boolean
  error: string | null
  submitLabel?: string
  promptOptional?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <form
      className="rounded-xl border border-border bg-card p-3 shadow-sm sm:p-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (!busy && !disabled) onSubmit()
      }}
    >
      <textarea
        value={prompt}
        onChange={(event) => onPrompt(event.target.value)}
        placeholder={placeholder}
        rows={3}
        maxLength={2000}
        className="field-area min-h-22 border-0 bg-transparent px-1 py-0 text-[17px] leading-7 focus-visible:ring-0"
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
      <div className="mt-3 space-y-3">
        {children}
        {advanced !== undefined ? (
          <div>
            <button type="button" onClick={() => setOpen((value) => !value)} className="flex items-center gap-1 text-[13px] text-muted-foreground hover:text-foreground">
              <ChevronDown size={14} className={cn('transition-transform', open && 'rotate-180')} />
              高级
            </button>
            {open ? <div className="mt-2 grid grid-cols-2 gap-3 rounded-lg bg-muted/50 p-3">{advanced}</div> : null}
          </div>
        ) : null}
        {error !== null ? <p className="text-[13px] text-destructive">{error}</p> : null}
        <Button type="submit" size="lg" className="w-full" disabled={busy || disabled || (prompt.trim() === '' && !promptOptional)}>
          {busy ? <Spinner /> : <Sparkles size={16} />}
          {busy ? '提交中' : submitLabel}
        </Button>
      </div>
    </form>
  )
}

import type { ReactNode } from 'react'

import { cn } from '@/lib/utils'

export function Switch({ checked, onChange, label, disabled = false }: { checked: boolean; onChange: (value: boolean) => void; label: ReactNode; disabled?: boolean }) {
  return (
    <label className={cn('inline-flex cursor-pointer items-center gap-2.5 text-sm select-none', disabled && 'cursor-not-allowed opacity-50')}>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn('relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors', checked ? 'bg-primary' : 'bg-input')}
      >
        <span className={cn('absolute top-[3px] size-4 rounded-full bg-card shadow transition-[left]', checked ? 'left-[19px]' : 'left-[3px]')} />
      </button>
      {label}
    </label>
  )
}

export function Segmented<T extends string | number>({ value, options, onChange, disabled = false }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (value: T) => void; disabled?: boolean }) {
  return (
    <div className="flex h-9 w-full rounded-md border border-border bg-muted p-0.5">
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={cn(
            'h-full min-w-0 flex-1 whitespace-nowrap rounded-[5px] px-2 text-[13px] font-medium transition-colors disabled:opacity-50',
            option.value === value ? 'bg-card text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function Field({ label, hint, children, className }: { label: string; hint?: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[13px] font-medium text-foreground">{label}</span>
        {hint !== undefined ? <span className="text-xs text-muted-foreground">{hint}</span> : null}
      </div>
      {children}
    </div>
  )
}

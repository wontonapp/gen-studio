import type { ComponentProps, ReactNode } from 'react'

import { cn } from '@/lib/utils'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
type Size = 'sm' | 'md' | 'lg' | 'icon'

const VARIANTS: Record<Variant, string> = {
  primary: 'bg-primary text-primary-foreground hover:bg-primary/90 disabled:bg-accent disabled:text-muted-foreground disabled:opacity-100',
  secondary: 'border border-border bg-card text-foreground hover:bg-accent',
  ghost: 'text-muted-foreground hover:bg-accent hover:text-foreground',
  danger: 'border border-border bg-card text-destructive hover:bg-destructive/10'
}

const SIZES: Record<Size, string> = {
  sm: 'h-8 rounded-md px-3 text-[13px]',
  md: 'h-10 rounded-md px-4 text-sm',
  lg: 'h-12 rounded-lg px-6 text-[15px]',
  icon: 'size-9 rounded-md'
}

export function Button({ variant = 'primary', size = 'md', className, type = 'button', ...props }: ComponentProps<'button'> & { variant?: Variant; size?: Size }) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex shrink-0 items-center justify-center gap-2 font-medium whitespace-nowrap transition-[background-color,border-color,color,scale] duration-150 outline-none active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none',
        VARIANTS[variant],
        SIZES[size],
        className
      )}
      {...props}
    />
  )
}

export function IconButton({ label, className, ...props }: ComponentProps<'button'> & { label: string }) {
  return <Button variant="ghost" size="icon" aria-label={label} title={label} className={className} {...props} />
}

export function Spinner({ className }: { className?: string }) {
  return (
    <span className={cn('inline-block size-3.5 animate-spin rounded-full border-2 border-current border-r-transparent', className)} aria-hidden="true" />
  )
}

export function StatusDot({ tone = 'live', children }: { tone?: 'live' | 'ok' | 'muted' | 'error'; children: ReactNode }) {
  const color = tone === 'ok' ? 'bg-ok' : tone === 'error' ? 'bg-destructive' : tone === 'muted' ? 'bg-muted-foreground/40' : 'bg-seal'
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <span className={cn('size-1.5 rounded-full', color)} />
      {children}
    </span>
  )
}

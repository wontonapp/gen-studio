import { useEffect, useRef, useState } from 'react'

import { useTheme, type ThemeChoice } from '@/lib/theme'
import { cn } from '@/lib/utils'
import { Check, Monitor, Moon, Sun } from './icons'

const OPTIONS: { value: ThemeChoice; label: string; Icon: typeof Sun }[] = [
  { value: 'system', label: '跟随系统', Icon: Monitor },
  { value: 'light', label: '亮色', Icon: Sun },
  { value: 'dark', label: '暗色', Icon: Moon }
]

/** Same corner control in every family app: one icon, three choices. */
export function ThemeMenu({ className }: { className?: string }) {
  const { theme, resolved, setTheme } = useTheme()
  const [open, setOpen] = useState(false)
  const Trigger = theme === 'system' ? Monitor : resolved === 'dark' ? Moon : Sun
  const box = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const away = (event: MouseEvent): void => {
      if (box.current !== null && !box.current.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', away)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  return (
    <div ref={box} className={cn('relative', className)}>
      <button
        type="button"
        aria-label="外观"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="icon-btn data-kubai-trigger"
      >
        <Trigger size={18} />
      </button>
      {open ? (
        <div className="absolute top-10 right-0 z-50 w-36 overflow-hidden rounded-xl border border-border bg-popover p-1 shadow-lg">
          {OPTIONS.map(({ value, label, Icon }) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                setTheme(value)
                setOpen(false)
              }}
              className="flex h-9 w-full items-center gap-2 rounded-lg px-2.5 text-sm text-foreground hover:bg-accent"
            >
              <Icon size={16} className="text-muted-foreground" />
              <span className="flex-1 text-left">{label}</span>
              {theme === value ? <Check size={14} className="text-primary" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

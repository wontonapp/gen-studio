import { useEffect, type ReactNode } from 'react'
import { X } from './icons'

export function Lightbox({ src, video = false, onClose, children }: { src: string; video?: boolean; onClose: () => void; children?: ReactNode }) {
  useEffect(() => {
    const listener = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', listener)
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', listener)
      document.body.style.overflow = ''
    }
  }, [onClose])
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-overlay p-3 backdrop-blur-sm" onClick={onClose}>
      <button type="button" aria-label="关闭" className="absolute top-3 right-3 grid size-10 place-items-center rounded-full bg-card/90 text-foreground shadow-lg">
        <X size={20} />
      </button>
      {video ? (
        <video src={src} controls autoPlay playsInline className="max-h-[88dvh] max-w-full rounded-lg bg-black shadow-lg" onClick={(event) => event.stopPropagation()} />
      ) : (
        <img src={src} alt="" className="max-h-[88dvh] max-w-full rounded-lg object-contain shadow-lg" onClick={(event) => event.stopPropagation()} />
      )}
      {children}
    </div>
  )
}

export function Confirm({ open, title, body, confirmLabel = '删除', onConfirm, onClose }: { open: boolean; title: string; body: string; confirmLabel?: string; onConfirm: () => void; onClose: () => void }) {
  useEffect(() => {
    if (!open) return
    const listener = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [open, onClose])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-overlay p-4 backdrop-blur-sm" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="w-full max-w-sm rounded-xl border border-border bg-card p-5 shadow-lg" onClick={(event) => event.stopPropagation()}>
        <h3 className="text-[15px] font-semibold">{title}</h3>
        <p className="mt-1.5 text-sm text-muted-foreground">{body}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-9 rounded-md px-3 text-sm text-muted-foreground hover:bg-accent">
            取消
          </button>
          <button
            type="button"
            onClick={() => {
              onConfirm()
              onClose()
            }}
            className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}

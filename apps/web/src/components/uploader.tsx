import { useCallback, useEffect, useRef, useState } from 'react'
import { FileAudio, FileVideo, ImagePlus, X } from 'lucide-react'

import { api, humanError } from '@/lib/api'
import type { AssetView } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Spinner } from './button'

export interface Picked {
  asset: AssetView
  preview: string
}

export function usePicked(max: number, accept: string) {
  const [items, setItems] = useState<Picked[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const previews = useRef<string[]>([])

  useEffect(
    () => () => {
      for (const preview of previews.current) URL.revokeObjectURL(preview)
    },
    []
  )

  const add = useCallback(
    async (files: FileList | File[]) => {
      const room = max - items.length
      if (room <= 0) return
      setBusy(true)
      setError(null)
      try {
        for (const file of [...files].slice(0, room)) {
          const asset = await api.upload(file)
          const preview = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : ''
          previews.current.push(preview)
          setItems((current) => [...current, { asset, preview }])
        }
      } catch (cause) {
        setError(humanError(cause).message)
      } finally {
        setBusy(false)
      }
    },
    [items.length, max]
  )

  const remove = useCallback((index: number) => {
    setItems((current) => current.filter((_, at) => at !== index))
  }, [])

  const clear = useCallback(() => setItems([]), [])
  const restore = useCallback((assets: AssetView[]) => {
    setItems(assets.map((asset) => ({ asset, preview: asset.url })))
  }, [])
  return { items, busy, error, add, remove, clear, restore, accept }
}

export function Uploader({ items, onAdd, onRemove, accept, max, busy, label }: { items: Picked[]; onAdd: (files: FileList) => void; onRemove: (index: number) => void; accept: string; max: number; busy: boolean; label: string }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((item, index) => (
        <div key={item.asset.assetId} className="group relative size-20 overflow-hidden rounded-lg border border-border bg-muted">
          {item.asset.mime.startsWith('image/') ? (
            <img src={item.preview} alt="" className="size-full object-cover" />
          ) : (
            <span className="grid size-full place-items-center text-muted-foreground">{item.asset.mime.startsWith('video/') ? <FileVideo size={20} /> : <FileAudio size={20} />}</span>
          )}
          <button
            type="button"
            aria-label="移除"
            onClick={() => onRemove(index)}
            className="absolute top-1 right-1 grid size-5 place-items-center rounded-full bg-background/90 text-foreground shadow-sm"
          >
            <X size={12} />
          </button>
        </div>
      ))}
      {items.length < max ? (
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={busy}
          className={cn('grid size-20 place-items-center gap-1 rounded-lg border border-dashed border-input text-muted-foreground transition-colors hover:border-ring hover:text-foreground', busy && 'opacity-60')}
        >
          {busy ? <Spinner /> : <ImagePlus size={18} />}
          <span className="text-[11px]">{label}</span>
        </button>
      ) : null}
      <input
        ref={input}
        type="file"
        accept={accept}
        multiple={max > 1}
        className="hidden"
        onChange={(event) => {
          if (event.target.files !== null && event.target.files.length > 0) onAdd(event.target.files)
          event.target.value = ''
        }}
      />
    </div>
  )
}

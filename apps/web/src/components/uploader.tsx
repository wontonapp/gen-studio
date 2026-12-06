import { useCallback, useEffect, useRef, useState } from 'react'
import { AudioWaveform, FileAudio, FileVideo, ImagePlus, X } from './icons'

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

type Kind = 'image' | 'audio' | 'video'

const ICONS: Record<Kind, typeof ImagePlus> = { image: ImagePlus, audio: AudioWaveform as typeof ImagePlus, video: FileVideo }

export function Uploader({
  items,
  onAdd,
  onRemove,
  accept,
  max,
  busy,
  label,
  icon = 'image',
  drop = false
}: {
  items: Picked[]
  onAdd: (files: FileList) => void
  onRemove: (index: number) => void
  accept: string
  max: number
  busy: boolean
  label: string
  icon?: Kind
  drop?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  const Icon = ICONS[icon]
  const file = (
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
  )

  if (drop) {
    return (
      <div>
        {items.length === 0 ? (
          <button
            type="button"
            onClick={() => input.current?.click()}
            disabled={busy}
            className={cn(
              'flex min-h-36 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-input bg-muted/40 text-muted-foreground transition-colors hover:border-ring hover:text-foreground',
              busy && 'opacity-60'
            )}
          >
            {busy ? <Spinner /> : <Icon size={26} />}
            <span className="text-sm text-foreground">{label}</span>
            <span className="text-xs">点这里选一张图或一段视频</span>
          </button>
        ) : (
          <div className="relative overflow-hidden rounded-xl bg-muted">
            {items[0]!.asset.mime.startsWith('image/') ? (
              <img src={items[0]!.preview} alt="" className="max-h-64 w-full object-contain" />
            ) : (
              <video src={items[0]!.preview} className="max-h-64 w-full" muted playsInline controls />
            )}
            <button
              type="button"
              aria-label="移除"
              onClick={() => onRemove(0)}
              className="absolute top-2 right-2 grid size-7 place-items-center rounded-full bg-background/90 text-foreground shadow-sm"
            >
              <X size={14} />
            </button>
          </div>
        )}
        {file}
      </div>
    )
  }

  return (
    <div className="flex flex-wrap gap-2">
      {items.map((item, index) => (
        <div key={item.asset.assetId} className="group relative size-16 overflow-hidden rounded-xl border border-border bg-muted">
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
          className={cn(
            'grid size-16 place-items-center gap-0.5 rounded-xl border border-dashed border-input text-muted-foreground transition-colors hover:border-ring hover:text-foreground',
            busy && 'opacity-60'
          )}
        >
          {busy ? <Spinner /> : <Icon size={18} />}
          <span className="text-[11px]">{label}</span>
        </button>
      ) : null}
      {file}
    </div>
  )
}

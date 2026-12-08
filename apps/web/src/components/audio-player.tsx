import { useEffect, useRef, useState } from 'react'

import { cn } from '@/lib/utils'
import { AudioWaveform, Pause, Play } from './icons'

function clock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00'
  const whole = Math.floor(seconds)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}

/** Quiet audio bar with real time from the file, no browser chrome. */
export function AudioPlayer({ src, className, cover = false }: { src: string; className?: string; cover?: boolean }) {
  const audio = useRef<HTMLAudioElement>(null)
  const [playing, setPlaying] = useState(false)
  const [current, setCurrent] = useState(0)
  const [duration, setDuration] = useState(0)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    const element = audio.current
    if (element === null) return
    const time = (): void => setCurrent(element.currentTime)
    const loaded = (): void => setDuration(element.duration)
    const ended = (): void => {
      setPlaying(false)
      setCurrent(0)
    }
    const failedToPlay = (): void => setFailed(true)
    setFailed(false)
    setPlaying(false)
    setCurrent(0)
    setDuration(0)
    element.addEventListener('timeupdate', time)
    element.addEventListener('loadedmetadata', loaded)
    element.addEventListener('ended', ended)
    element.addEventListener('error', failedToPlay)
    return () => {
      element.removeEventListener('timeupdate', time)
      element.removeEventListener('loadedmetadata', loaded)
      element.removeEventListener('ended', ended)
      element.removeEventListener('error', failedToPlay)
    }
  }, [src])

  const toggle = (): void => {
    const element = audio.current
    if (element === null) return
    if (playing) {
      element.pause()
      setPlaying(false)
    } else {
      void element.play().then(() => setPlaying(true)).catch(() => setFailed(true))
    }
  }

  const seek = (fraction: number): void => {
    const element = audio.current
    if (element === null || duration <= 0) return
    element.currentTime = fraction * duration
    setCurrent(element.currentTime)
  }

  const ratio = duration > 0 ? Math.min(1, current / duration) : 0
  const play = (
    <button type="button" aria-label={playing ? '暂停' : '播放'} onClick={toggle} className={cn('grid place-items-center rounded-full bg-primary text-primary-foreground', cover ? 'size-12' : 'size-9 shrink-0')}>
      {playing ? <Pause size={cover ? 18 : 16} /> : <Play size={cover ? 18 : 16} />}
    </button>
  )

  if (cover) {
    return (
      <div className={cn('relative flex aspect-square flex-col justify-between overflow-hidden bg-[linear-gradient(155deg,var(--secondary),var(--muted))] p-3', className)}>
        <AudioWaveform size={28} className="text-muted-foreground/35" strokeWidth={1.2} />
        <span />
        <div className="flex justify-center">{play}</div>
        <div>
          <button
            type="button"
            aria-label="跳转"
            className="relative block h-4 w-full"
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect()
              seek((event.clientX - box.left) / box.width)
            }}
          >
            <span className="absolute top-1/2 left-0 h-1 w-full -translate-y-1/2 rounded-full bg-background/70" />
            <span className="absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-full bg-seal" style={{ width: `${ratio * 100}%` }} />
          </button>
          <div className="mt-0.5 flex justify-between text-[11px] text-muted-foreground tabular">
            <span>{clock(current)}</span>
            <span>{failed ? '播放失败' : clock(duration)}</span>
          </div>
        </div>
        <audio ref={audio} src={src} preload="metadata" />
      </div>
    )
  }

  return (
    <div className={cn('flex items-center gap-3 rounded-xl bg-muted/70 px-3 py-2.5', className)}>
      {play}
      <div className="min-w-0 flex-1">
        <button
          type="button"
          aria-label="跳转"
          className="relative block h-4 w-full"
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect()
            seek((event.clientX - box.left) / box.width)
          }}
        >
          <span className="absolute top-1/2 left-0 h-1 w-full -translate-y-1/2 rounded-full bg-input" />
          <span className="absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-full bg-seal" style={{ width: `${ratio * 100}%` }} />
        </button>
        <div className="mt-0.5 flex justify-between text-[11px] text-muted-foreground tabular">
          <span>{clock(current)}</span>
          <span>{failed ? '播放失败' : clock(duration)}</span>
        </div>
      </div>
      <audio ref={audio} src={src} preload="metadata" />
    </div>
  )
}

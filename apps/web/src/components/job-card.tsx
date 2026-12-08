import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'

import { humanError } from '@/lib/api'
import { useJobs } from '@/lib/jobs'
import { ERROR_LABELS, KIND_META } from '@/lib/meta'
import type { GenJob } from '@/lib/types'
import { cn } from '@/lib/utils'
import { AudioPlayer } from './audio-player'
import { Button, IconButton, Spinner } from './button'
import { ArrowLeft, Download, File, Maximize, MoreHorizontal, Play, RotateCcw, Trash, X } from './icons'
import { Confirm, Lightbox } from './overlays'

function headline(job: GenJob): string {
  if (job.kind === 'upscale') {
    const first = job.inputs[0]
    if (first !== undefined) return first.mime.startsWith('video/') ? '放大的视频' : '放大的图片'
    return '放大的作品'
  }
  return typeof job.params.prompt === 'string' && job.params.prompt !== '' ? job.params.prompt : KIND_META[job.kind].title
}

export function JobCard({ job }: { job: GenJob }) {
  const { cancel, remove, setSeed } = useJobs()
  const navigate = useNavigate()
  const [zoom, setZoom] = useState(false)
  const [zoomVideo, setZoomVideo] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [menu, setMenu] = useState(false)
  const menuBox = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const title = headline(job)
  const active = !['succeeded', 'failed', 'cancelled'].includes(job.status)
  const output = job.outputs[0]
  const downloadUrl = output === undefined ? '' : `${output.url}${output.url.includes('?') ? '&' : '?'}download=1`

  const again = (): void => {
    setSeed({
      kind: job.kind,
      model: job.model,
      params: { ...job.params },
      inputs: job.inputs.map((input) => ({ assetId: input.assetId, url: input.url, mime: input.mime, role: input.role }))
    })
    navigate(KIND_META[job.kind].path)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  useEffect(() => {
    if (!menu) return
    const away = (event: MouseEvent): void => {
      if (menuBox.current !== null && !menuBox.current.contains(event.target as Node)) setMenu(false)
    }
    document.addEventListener('mousedown', away)
    return () => document.removeEventListener('mousedown', away)
  }, [menu])

  const act = async (run: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setActionError(null)
    try {
      await run()
    } catch (cause) {
      setActionError(humanError(cause).message)
    } finally {
      setBusy(false)
    }
  }

  if (active) {
    return (
      <article className="rounded-xl border border-border bg-card/80 px-3 py-2.5">
        <div className="flex items-start gap-2">
          <p className="line-clamp-1 min-w-0 flex-1 text-sm text-foreground">{title}</p>
          <button type="button" disabled={busy} onClick={() => void act(() => cancel(job.id))} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            {busy ? <Spinner /> : <X size={12} />}取消
          </button>
        </div>
        <div className="mt-1.5 flex items-baseline justify-between text-xs text-muted-foreground tabular">
          <span>
            {job.status === 'queued'
              ? job.queuePosition !== undefined && job.queuePosition > 0
                ? `排在第 ${job.queuePosition} 位${job.estimatedWaitSec === undefined ? '' : `，约 ${job.estimatedWaitSec} 秒`}`
                : '正在排队'
              : job.status === 'loading_model' || job.status === 'assigned'
                ? '正在准备'
                : job.status === 'cancelling'
                  ? '正在取消'
                  : `${job.stageMessage ?? '正在生成'} ${Math.round(job.progress * 100)}%`}
          </span>
          <span className="text-seal animate-breathe">●</span>
        </div>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-seal transition-[width] duration-500" style={{ width: `${job.status === 'queued' ? 4 : Math.max(6, job.progress * 100)}%` }} />
        </div>
        {actionError !== null ? <p className="mt-1 text-xs text-destructive">{actionError}</p> : null}
      </article>
    )
  }

  if (job.status === 'failed' || job.status === 'cancelled') {
    return (
      <article className="rounded-xl border border-border bg-card p-3">
        <p className="line-clamp-1 text-sm text-foreground">{title}</p>
        <p className="mt-1 text-[13px] text-destructive">{job.error?.message ?? (job.status === 'cancelled' ? '已取消' : '任务失败了')}</p>
        <div className="mt-2 flex items-center gap-1">
          <Button variant="ghost" size="sm" onClick={again}>
            <RotateCcw size={14} />再试一次
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void act(() => remove(job.id))} disabled={busy}>
            <Trash size={14} />删除
          </Button>
        </div>
        <details className="mt-1 text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">换了几次都不行？</summary>
          <p className="mt-1">原因：{ERROR_LABELS[job.error?.code ?? ''] ?? '未知'}（{job.error?.code ?? 'unknown'}）；任务号 {job.id}</p>
        </details>
        {actionError !== null ? <p className="mt-1 text-xs text-destructive">{actionError}</p> : null}
      </article>
    )
  }

  return (
    <article className="group relative">
      {output !== undefined ? (
        <div className="relative overflow-hidden rounded-xl bg-muted">
          {output.mime.startsWith('image/') ? (
            <button type="button" onClick={() => setZoom(true)} className="block w-full">
              <img src={output.url} alt={title} loading="lazy" className="aspect-square w-full object-cover transition-transform duration-300 group-hover:scale-[1.01]" />
            </button>
          ) : output.mime.startsWith('video/') ? (
            <button type="button" aria-label={`播放 ${title}`} onClick={() => setZoomVideo(true)} className="relative block w-full">
              <video src={output.url} poster={output.posterUrl} muted playsInline preload="metadata" className="aspect-square w-full bg-black object-cover" />
              <span className="absolute right-2 bottom-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] text-white tabular">
                {output.durationSec === undefined ? '视频' : `${Math.floor(output.durationSec / 60)}:${String(Math.round(output.durationSec % 60)).padStart(2, '0')}`}
              </span>
              <span className="absolute bottom-2 left-2 grid size-7 place-items-center rounded-full bg-black/55 text-white backdrop-blur">
                <Play size={13} />
              </span>
            </button>
          ) : output.mime.startsWith('audio/') ? (
            <AudioPlayer src={output.url} cover />
          ) : (
            <a href={downloadUrl} download className="grid aspect-square w-full place-items-center content-center gap-2 bg-secondary text-muted-foreground">
              <File size={48} />
              <span className="text-xs">文本结果</span>
            </a>
          )}
        </div>
      ) : null}
      {output !== undefined ? (
            <div ref={menuBox} className="absolute top-2 right-2 opacity-100 transition-opacity md:opacity-0 md:group-hover:opacity-100 md:group-focus-within:opacity-100">
              <IconButton label="更多" className="size-8 bg-background/85 shadow-sm backdrop-blur" aria-expanded={menu} onClick={() => setMenu((value) => !value)}>
                <MoreHorizontal size={15} />
              </IconButton>
              {menu ? (
                <div className="mt-1 w-36 overflow-hidden rounded-xl border border-border bg-popover p-1 text-[13px] shadow-lg">
                  <a href={downloadUrl} download className="flex h-8 items-center gap-2 rounded-lg px-2 hover:bg-accent">
                    <Download size={14} />下载
                  </a>
                  <button type="button" onClick={() => { setMenu(false); again() }} className="flex h-8 w-full items-center gap-2 rounded-lg px-2 hover:bg-accent">
                    <RotateCcw size={14} />再来一版
                  </button>
                  {output.mime.startsWith('image/') ? (
                    <>
                      <button
                        type="button"
                        className="flex h-8 w-full items-center gap-2 rounded-lg px-2 hover:bg-accent"
                        onClick={() => {
                          setMenu(false)
                          setSeed({ kind: 'video', model: 'minimax-h3-fl2va', params: { model: 'minimax-h3-fl2va', prompt: typeof job.params.prompt === 'string' ? job.params.prompt : '' }, inputs: [{ assetId: output.assetId, url: output.url, mime: output.mime, role: 'first_frame' }] })
                          navigate('/video')
                        }}
                      >
                        <ArrowLeft size={14} />用作首帧
                      </button>
                      <button
                        type="button"
                        className="flex h-8 w-full items-center gap-2 rounded-lg px-2 hover:bg-accent"
                        onClick={() => {
                          setMenu(false)
                          setSeed({ kind: 'upscale', model: 'seedvr2', params: {}, inputs: [{ assetId: output.assetId, url: output.url, mime: output.mime, role: 'input' }] })
                          navigate('/upscale')
                        }}
                      >
                        <Maximize size={14} />放大
                      </button>
                    </>
                  ) : null}
                  <Link to={`/job/${job.id}`} className="flex h-8 items-center gap-2 rounded-lg px-2 hover:bg-accent" onClick={() => setMenu(false)}>
                    <MoreHorizontal size={14} />详情
                  </Link>
                  <button type="button" onClick={() => { setMenu(false); setConfirm(true) }} className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-destructive hover:bg-accent">
                    <Trash size={14} />删除
                  </button>
                </div>
              ) : null}
            </div>
      ) : null}
      <div className="mt-1 px-0.5">
        <Link to={`/job/${job.id}`} className="line-clamp-1 block text-[13px] leading-5 text-foreground hover:underline">
          {title}
        </Link>
      </div>

      {zoom && output !== undefined ? <Lightbox src={output.url} onClose={() => setZoom(false)} /> : null}
      {zoomVideo && output !== undefined ? <Lightbox src={output.url} video onClose={() => setZoomVideo(false)} /> : null}
      <Confirm
        open={confirm}
        title="删除这条作品？"
        body="成品文件会一起删掉，找不回来。"
        onClose={() => setConfirm(false)}
        onConfirm={() => void act(() => remove(job.id))}
      />
    </article>
  )
}

export function JobGrid({ jobs, className }: { jobs: GenJob[]; className?: string }) {
  return (
    <div className={cn('grid grid-cols-2 items-start gap-x-2 gap-y-4 sm:grid-cols-3 xl:grid-cols-4', className)}>
      {jobs.map((job) => (
        <JobCard key={job.id} job={job} />
      ))}
    </div>
  )
}

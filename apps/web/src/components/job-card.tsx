import { useState } from 'react'
import { Link, useNavigate } from 'react-router'

import { useJobs } from '@/lib/jobs'
import { ERROR_LABELS, KIND_META } from '@/lib/meta'
import type { GenJob } from '@/lib/types'
import { cn } from '@/lib/utils'
import { AudioPlayer } from './audio-player'
import { Button, IconButton, Spinner } from './button'
import { ArrowLeft, Download, Maximize, MoreHorizontal, RotateCcw, Trash, X } from './icons'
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
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const title = headline(job)
  const active = job.status === 'queued' || job.status === 'loading_model' || job.status === 'running'
  const output = job.outputs[0]
  const downloadUrl = output === undefined ? '' : `${output.url}${output.url.includes('?') ? '&' : '?'}download=1`

  const again = (): void => {
    setSeed({
      kind: job.kind,
      params: { ...job.params },
      inputs: job.inputs.map((input) => ({ assetId: input.assetId, url: input.url, mime: input.mime, role: input.role }))
    })
    navigate(KIND_META[job.kind].path)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const act = async (run: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await run()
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
              : job.status === 'loading_model'
                ? '正在准备'
                : `${job.stageMessage ?? '正在生成'} ${Math.round(job.progress * 100)}%`}
          </span>
          <span className="text-seal animate-breathe">●</span>
        </div>
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-seal transition-[width] duration-500" style={{ width: `${job.status === 'queued' ? 4 : Math.max(6, job.progress * 100)}%` }} />
        </div>
      </article>
    )
  }

  if (job.status === 'failed' || job.status === 'cancelled') {
    return (
      <article className="rounded-xl border border-border bg-card p-3">
        <p className="line-clamp-1 text-sm text-foreground">{title}</p>
        <p className="mt-1 text-[13px] text-destructive">{job.error?.message ?? '已取消'}</p>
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
          <p className="mt-1">原因：{ERROR_LABELS[job.error?.code ?? ''] ?? '未知'}；任务号 {job.id}</p>
        </details>
      </article>
    )
  }

  return (
    <article className="group">
      {output !== undefined ? (
        <div className="relative overflow-hidden rounded-xl bg-muted">
          {output.mime.startsWith('image/') ? (
            <button type="button" onClick={() => setZoom(true)} className="block w-full">
              <img src={output.url} alt={title} loading="lazy" className="aspect-square w-full object-cover transition-transform duration-300 group-hover:scale-[1.01]" />
            </button>
          ) : output.mime.startsWith('video/') ? (
            <video src={output.url} poster={output.posterUrl} controls playsInline preload="metadata" className="aspect-square w-full bg-black object-cover" />
          ) : (
            <div className="grid aspect-[4/3] place-items-center p-3">
              <AudioPlayer src={output.url} className="w-full" />
            </div>
          )}
          <div className="absolute top-2 right-2 hidden gap-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 md:flex">
            <IconButton label="再来一版" className="size-8 bg-background/85 shadow-sm backdrop-blur" onClick={again}>
              <RotateCcw size={14} />
            </IconButton>
            <a
              href={downloadUrl}
              download
              aria-label="下载"
              className="icon-btn size-8 bg-background/85 shadow-sm backdrop-blur hover:bg-background"
            >
              <Download size={14} />
            </a>
            {output.mime.startsWith('image/') ? (
              <>
                <IconButton
                  label="用作首帧"
                  className="size-8 bg-background/85 shadow-sm backdrop-blur"
                  onClick={() => {
                    setSeed({ kind: 'video', params: { model: 'minimax-h3-fl2va', prompt: typeof job.params.prompt === 'string' ? job.params.prompt : '' }, inputs: [{ assetId: output.assetId, url: output.url, mime: output.mime, role: 'first_frame' }] })
                    navigate('/video')
                  }}
                >
                  <ArrowLeft size={14} />
                </IconButton>
                <IconButton label="放大" className="size-8 bg-background/85 shadow-sm backdrop-blur" onClick={() => setSeed({ kind: 'upscale', params: {}, inputs: [{ assetId: output.assetId, url: output.url, mime: output.mime, role: 'input' }] })}>
                  <Maximize size={14} />
                </IconButton>
              </>
            ) : null}
          </div>
          <Link to={`/job/${job.id}`} aria-label="更多" className="icon-btn absolute top-2 right-2 size-8 bg-background/85 shadow-sm backdrop-blur md:hidden">
            <MoreHorizontal size={14} />
          </Link>
        </div>
      ) : null}
      <div className="mt-1 flex items-start gap-1 px-0.5">
        <Link to={`/job/${job.id}`} className="line-clamp-1 min-w-0 flex-1 text-[13px] leading-5 text-foreground hover:underline">
          {title}
        </Link>
        <IconButton label="删除" className="size-6 shrink-0 text-muted-foreground" onClick={() => setConfirm(true)}>
          <Trash size={13} />
        </IconButton>
      </div>

      {zoom && output !== undefined ? <Lightbox src={output.url} onClose={() => setZoom(false)} /> : null}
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

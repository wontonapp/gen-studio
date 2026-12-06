import { useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { Download, RefreshCw, Trash2, X } from 'lucide-react'

import { useJobs } from '@/lib/jobs'
import { ERROR_LABELS, KIND_META, MODEL_NAMES } from '@/lib/meta'
import type { GenJob } from '@/lib/types'
import { cn, formatDuration, relativeTime } from '@/lib/utils'
import { Button, IconButton, Spinner, StatusDot } from './button'
import { Confirm, Lightbox } from './overlays'

function summary(job: GenJob): string[] {
  const params = job.params
  const parts: string[] = []
  if (typeof params.size === 'string') parts.push(params.size)
  if (typeof params.duration_sec === 'number') parts.push(`${params.duration_sec} 秒`)
  if (typeof params.resolution === 'string') parts.push(params.resolution)
  if (params.instrumental === true) parts.push('纯音乐')
  if (typeof params.scale === 'number') parts.push(`${params.scale} 倍`)
  if (typeof params.seed === 'number') parts.push(`种子 ${params.seed}`)
  return parts
}

export function JobCard({ job, onRegenerate, compact = false }: { job: GenJob; onRegenerate: (job: GenJob) => void; compact?: boolean }) {
  const { cancel, remove, setSeed } = useJobs()
  const navigate = useNavigate()
  const [zoom, setZoom] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const meta = KIND_META[job.kind]
  const Icon = meta.icon
  const percent = Math.round(job.progress * 100)
  const active = job.status === 'queued' || job.status === 'loading_model' || job.status === 'running'
  const output = job.outputs[0]
  const detail = typeof job.params.prompt === 'string' ? job.params.prompt : meta.title
  const downloadUrl = output === undefined ? '' : `${output.url}${output.url.includes('?') ? '&' : '?'}download=1`

  const act = async (run: () => Promise<void>): Promise<void> => {
    setBusy(true)
    try {
      await run()
    } finally {
      setBusy(false)
    }
  }

  return (
    <article className={cn('overflow-hidden rounded-xl border border-border bg-card shadow-sm', job.status === 'failed' && 'border-destructive/30')}>
      <div className="flex items-start gap-2.5 px-3 pt-3">
        <span className="mt-0.5 grid size-7 place-items-center rounded-md bg-muted text-muted-foreground">
          <Icon size={15} />
        </span>
        <div className="min-w-0 flex-1">
          {compact ? (
            <Link to={`/job/${job.id}`} className="line-clamp-2 text-sm leading-5 text-foreground hover:underline">
              {detail}
            </Link>
          ) : (
            <p className="line-clamp-2 text-sm leading-5 text-foreground">{detail}</p>
          )}
          {compact ? null : (
            <p className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
              <span>{MODEL_NAMES[job.model] ?? job.model}</span>
              <span aria-hidden="true">·</span>
              <span>{relativeTime(job.createdAt)}</span>
            </p>
          )}
        </div>
        {active ? (
          <StatusDot tone="live">
            <span className="animate-breathe">{job.status === 'queued' ? '排队' : job.status === 'loading_model' ? '加载' : '生成'}</span>
          </StatusDot>
        ) : job.status === 'succeeded' ? (
          <StatusDot tone="ok">完成</StatusDot>
        ) : null}
      </div>

      {active ? (
        <div className="px-3 pt-3 pb-3">
          <div className="flex items-baseline justify-between text-xs text-muted-foreground">
            <span>
              {job.status === 'queued'
                ? job.queuePosition !== undefined && job.queuePosition > 0
                  ? `排在第 ${job.queuePosition} 位${job.estimatedWaitSec === undefined ? '' : `，约 ${job.estimatedWaitSec} 秒`}`
                  : '等待排队'
                : job.status === 'loading_model'
                  ? '正在加载模型，通常不用等太久'
                  : `${job.stageMessage ?? '生成中'} ${percent}%`}
            </span>
            <button type="button" disabled={busy} onClick={() => void act(() => cancel(job.id))} className="inline-flex items-center gap-1 text-foreground hover:underline">
              {busy ? <Spinner /> : <X size={12} />}取消
            </button>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-seal transition-[width] duration-500" style={{ width: `${job.status === 'queued' ? 0 : Math.max(4, percent)}%` }} />
          </div>
        </div>
      ) : null}

      {job.status === 'succeeded' && output !== undefined ? (
        <div className="px-3 pb-1">
          {output.mime.startsWith('image/') ? (
            <button type="button" onClick={() => setZoom(true)} className="grid w-full place-items-center overflow-hidden rounded-lg bg-muted p-1">
              <img src={output.url} alt={detail} loading="lazy" className="max-h-[420px] w-auto max-w-full rounded-md object-contain" />
            </button>
          ) : output.mime.startsWith('video/') ? (
            <video
              src={output.url}
              poster={output.posterUrl}
              controls
              playsInline
              preload="metadata"
              className="w-full rounded-lg bg-black"
              onLoadedMetadata={() => undefined}
            />
          ) : (
            <div className="rounded-lg bg-muted p-2">
              <audio src={output.url} controls preload="metadata" className="w-full" />
              <p className="mt-1 px-1 text-xs text-muted-foreground">
                {output.durationSec === undefined ? '' : `${formatDuration(output.durationSec)} · `}
                {output.bytes > 0 ? `${Math.round(output.bytes / 1024)} KB` : ''}
              </p>
            </div>
          )}
          {compact ? null : (
            <div className="mt-2 flex flex-wrap items-center gap-1">
              <Button variant="ghost" size="sm" onClick={() => onRegenerate(job)}>
                <RefreshCw size={14} />再来一版
              </Button>
              <a href={downloadUrl} download className="inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] text-muted-foreground hover:bg-accent hover:text-foreground">
                <Download size={14} />下载
              </a>
              {output.mime.startsWith('image/') ? (
                <>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setSeed({
                        kind: 'video',
                        params: { model: 'minimax-h3-fl2va', prompt: typeof job.params.prompt === 'string' ? job.params.prompt : '' },
                        inputs: [{ assetId: output.assetId, url: output.url, mime: output.mime, role: 'first_frame' }]
                      })
                      navigate('/video')
                    }}
                  >
                    <span className="text-[13px]">用作首帧</span>
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setSeed({ kind: 'upscale', params: {}, inputs: [{ assetId: output.assetId, url: output.url, mime: output.mime, role: 'input' }] })}>
                    <span className="text-[13px]">放大</span>
                  </Button>
                </>
              ) : null}
            </div>
          )}
        </div>
      ) : null}

      {job.status === 'failed' || job.status === 'cancelled' ? (
        <div className="px-3 pt-2.5 pb-3">
          <p className="text-[13px] text-destructive">{job.error?.message ?? (job.status === 'cancelled' ? '已取消' : '没成功')}</p>
          <div className="mt-2 flex items-center gap-1">
            <Button variant="ghost" size="sm" onClick={() => onRegenerate(job)}>
              <RefreshCw size={14} />再试一次
            </Button>
            <Button variant="ghost" size="sm" onClick={() => void act(() => remove(job.id))} disabled={busy}>
              <Trash2 size={14} />删除
            </Button>
          </div>
          <details className="mt-1 text-xs text-muted-foreground">
            <summary className="cursor-pointer select-none">详情</summary>
            <p className="mt-1 break-all">
              {ERROR_LABELS[job.error?.code ?? ''] ?? job.error?.code ?? '未知'} · {job.id}
            </p>
          </details>
        </div>
      ) : null}

      {job.status === 'succeeded' && !compact ? (
        <div className="flex items-center justify-between border-t border-border px-3 py-1.5 text-xs text-muted-foreground">
          <span className="truncate">{summary(job).join(' · ')}</span>
          <span className="flex items-center gap-1">
            <Link to={`/job/${job.id}`} className="rounded px-1.5 py-1 hover:bg-accent hover:text-foreground">
              详情
            </Link>
            <IconButton label="删除" className="size-7" onClick={() => setConfirm(true)}>
              <Trash2 size={13} />
            </IconButton>
          </span>
        </div>
      ) : null}

      {zoom && output !== undefined ? <Lightbox src={output.url} onClose={() => setZoom(false)} /> : null}
      <Confirm
        open={confirm}
        title="删除这条记录？"
        body="成品文件会一起删掉，删了找不回来。"
        onClose={() => setConfirm(false)}
        onConfirm={() => {
          void act(() => remove(job.id))
        }}
      />
    </article>
  )
}

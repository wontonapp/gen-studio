import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'

import { JobCard } from '@/components/job-card'
import { Button, Spinner } from '@/components/button'
import { ArrowLeft, Download, Maximize, RotateCcw } from '@/components/icons'
import { api, humanError } from '@/lib/api'
import { useJobs } from '@/lib/jobs'
import { MODEL_NAMES } from '@/lib/meta'
import type { GenJob } from '@/lib/types'

const LABELS: Record<string, string> = {
  size: '尺寸',
  steps: '步数',
  seed: '种子',
  duration_sec: '时长（秒）',
  resolution: '清晰度',
  scale: '倍数',
  output_format: '格式',
  instrumental: '纯音乐',
  target_resolution: '目标分辨率',
  with_audio: '带声音'
}

export function JobPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { apply, jobs, setSeed, remove } = useJobs()
  const [job, setJob] = useState<GenJob | undefined>(jobs.find((entry) => entry.id === id))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (id === undefined) return
    let alive = true
    setError(null)
    setJob(undefined)
    void api
      .job(id)
      .then((loaded) => {
        if (alive) {
          setJob(loaded)
          apply(loaded)
        }
      })
      .catch((cause) => {
        if (alive) setError(humanError(cause).message)
      })
    return () => {
      alive = false
    }
  }, [id, apply])

  if (error !== null) {
    return (
      <div className="mx-auto max-w-3xl space-y-3">
        <Link to="/history" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
          <ArrowLeft size={15} />返回
        </Link>
        <p className="text-sm text-destructive">{error}</p>
      </div>
    )
  }

  if (job === undefined) {
    return (
      <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
        <Spinner /> 正在读…
      </p>
    )
  }

  const live = jobs.find((entry) => entry.id === id) ?? job
  const params = Object.entries(live.params).filter(([key]) => key !== 'prompt')
  const output = live.outputs[0]
  const again = (): void => {
    setSeed({ kind: live.kind, model: live.model, params: { ...live.params }, inputs: live.inputs.map((input) => ({ assetId: input.assetId, url: input.url, mime: input.mime, role: input.role })) })
    navigate(live.kind === 'image' ? '/' : live.kind === 'video' ? '/video' : live.kind === 'music' ? '/music' : '/upscale')
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link to="/history" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft size={15} />历史
      </Link>
      <JobCard job={live} />
      {output !== undefined ? (
        <div className="flex flex-wrap gap-2">
          <a href={`${output.url}${output.url.includes('?') ? '&' : '?'}download=1`} download className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground shadow-sm">
            <Download size={15} />下载
          </a>
          <Button variant="secondary" onClick={again}>
            <RotateCcw size={15} />再来一版
          </Button>
          {output.mime.startsWith('image/') ? (
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setSeed({ kind: 'video', model: 'minimax-h3-fl2va', params: { model: 'minimax-h3-fl2va', prompt: typeof live.params.prompt === 'string' ? live.params.prompt : '' }, inputs: [{ assetId: output.assetId, url: output.url, mime: output.mime, role: 'first_frame' }] })
                  navigate('/video')
                }}
              >
                <ArrowLeft size={15} />用作首帧
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setSeed({ kind: 'upscale', model: 'seedvr2', params: {}, inputs: [{ assetId: output.assetId, url: output.url, mime: output.mime, role: 'input' }] })
                  navigate('/upscale')
                }}
              >
                <Maximize size={15} />放大
              </Button>
            </>
          ) : null}
          <Button
            variant="ghost"
            onClick={() => {
              void remove(live.id).then(() => navigate('/history')).catch((cause) => setError(humanError(cause).message))
            }}
          >
            删除
          </Button>
        </div>
      ) : null}
      {typeof live.params.prompt === 'string' ? <p className="px-0.5 text-sm leading-6 text-foreground">{live.params.prompt}</p> : null}

      <section className="rounded-2xl border border-border bg-card p-4">
        <h2 className="text-[13px] font-medium text-muted-foreground">这一版用的设置</h2>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          {params.length === 0 ? (
            <p className="col-span-2 text-muted-foreground">都是默认值。</p>
          ) : (
            params.map(([key, value]) => (
              <Row key={key} label={LABELS[key] ?? key}>
                {typeof value === 'string' ? value : JSON.stringify(value)}
              </Row>
            ))
          )}
        </dl>
      </section>

      <details className="rounded-2xl border border-border bg-card p-4 text-sm">
        <summary className="cursor-pointer select-none text-[13px] text-muted-foreground">技术细节</summary>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
          <Row label="模型">{MODEL_NAMES[live.model] ?? live.model}</Row>
          <Row label="任务号">
            <span className="font-mono text-xs">{live.id}</span>
          </Row>
        </dl>
      </details>

      {live.inputs.length > 0 ? (
        <section className="rounded-2xl border border-border bg-card p-4">
          <h2 className="text-[13px] font-medium text-muted-foreground">用的素材</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {live.inputs.map((input) =>
              input.mime.startsWith('image/') ? (
                <img key={input.assetId} src={input.url} alt="" className="size-20 rounded-xl object-cover" />
              ) : input.mime.startsWith('video/') ? (
                <video key={input.assetId} src={input.url} className="h-20 rounded-xl" muted playsInline />
              ) : (
                <audio key={input.assetId} src={input.url} controls className="w-56" />
              )
            )}
          </div>
        </section>
      ) : null}
    </div>
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-all">{children}</dd>
    </>
  )
}

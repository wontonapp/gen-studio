import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { ArrowLeft } from 'lucide-react'

import { JobCard } from '@/components/job-card'
import { regenerate } from '@/components/feed'
import { Spinner } from '@/components/button'
import { api, humanError } from '@/lib/api'
import { useJobs } from '@/lib/jobs'
import { KIND_META, MODEL_NAMES } from '@/lib/meta'
import type { GenJob } from '@/lib/types'

export function JobPage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { setSeed, apply, jobs } = useJobs()
  const [job, setJob] = useState<GenJob | undefined>(jobs.find((entry) => entry.id === id))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (id === undefined) return
    let alive = true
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

  const live = jobs.find((entry) => entry.id === id)
  const shown = live ?? job

  if (error !== null) {
    return (
      <div className="space-y-3">
        <Link to="/history" className="inline-flex items-center gap-1 text-sm text-muted-foreground">
          <ArrowLeft size={15} />返回
        </Link>
        <p className="text-sm text-destructive">{error}</p>
      </div>
    )
  }

  if (shown === undefined) {
    return (
      <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
        <Spinner /> 正在读…
      </p>
    )
  }

  const meta = KIND_META[shown.kind]
  const labels: Record<string, string> = {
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
  const params = Object.entries(shown.params).filter(([key]) => key !== 'prompt')

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <Link to="/history" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeftIcon />历史
        </Link>
        <span className="text-xs text-muted-foreground">
          {meta.label} · {MODEL_NAMES[shown.model] ?? shown.model}
        </span>
      </div>
      <JobCard
        job={shown}
        onRegenerate={(target) => {
          regenerate(setSeed, target)
          navigate(KIND_META[target.kind].path)
        }}
      />
      <section className="rounded-xl border border-border bg-card p-4">
        <h2 className="text-[13px] font-medium text-muted-foreground">参数</h2>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          {typeof shown.params.prompt === 'string' ? (
            <>
              <dt className="text-muted-foreground">提示词</dt>
              <dd className="break-words">{shown.params.prompt}</dd>
            </>
          ) : null}
          {params.map(([key, value]) => (
            <Fragment key={key}>
              <dt className="text-muted-foreground">{labels[key] ?? key}</dt>
              <dd className="break-all">{typeof value === 'string' ? value : JSON.stringify(value)}</dd>
            </Fragment>
          ))}
          <dt className="text-muted-foreground">任务号</dt>
          <dd className="font-mono text-xs break-all">{shown.id}</dd>
        </dl>
      </section>
      {shown.inputs.length > 0 ? (
        <section className="rounded-xl border border-border bg-card p-4">
          <h2 className="text-[13px] font-medium text-muted-foreground text-muted-foreground">用的素材</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            {shown.inputs.map((input) =>
              input.mime.startsWith('image/') ? (
                <img key={input.assetId} src={input.url} alt="" className="size-20 rounded-lg object-cover" />
              ) : input.mime.startsWith('video/') ? (
                <video key={input.assetId} src={input.url} className="h-20 rounded-lg" muted playsInline />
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

function ArrowLeftIcon() {
  return <ArrowLeft size={15} />
}

function Fragment({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}

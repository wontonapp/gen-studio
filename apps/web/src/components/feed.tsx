import { useEffect, type ReactNode } from 'react'
import { Link } from 'react-router'

import { useJobs, type ComposerSeed } from '@/lib/jobs'
import { KIND_META } from '@/lib/meta'
import type { AssetView, GenJob, JobKind } from '@/lib/types'
import { JobCard } from './job-card'

export function ActiveJobs({ kind }: { kind: JobKind }) {
  const { jobs } = useJobs()
  const active = jobs.filter((job) => job.kind === kind && (job.status === 'queued' || job.status === 'loading_model' || job.status === 'running'))
  if (active.length === 0) return null
  return (
    <div className="space-y-2">
      {active.map((job) => (
        <JobCard key={job.id} job={job} />
      ))}
    </div>
  )
}

export function Gallery({ kind, limit = 12 }: { kind: JobKind; limit?: number }) {
  const { jobs } = useJobs()
  const done = jobs.filter((job) => job.kind === kind && job.status !== 'queued' && job.status !== 'loading_model' && job.status !== 'running').slice(0, limit)
  const meta = KIND_META[kind]
  return (
    <section>
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="text-[13px] font-medium text-muted-foreground">作品</h2>
        <Link to={`/history?kind=${kind}`} className="text-xs text-muted-foreground hover:text-foreground">
          查看全部
        </Link>
      </div>
      {done.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-4 py-12 text-center text-sm text-muted-foreground">
          在这里做的事会出现在这里，先从上面写一句话开始。
        </div>
      ) : (
        <div className="grid grid-cols-2 items-start gap-x-3 gap-y-5 sm:grid-cols-3 xl:grid-cols-4">
          {done.map((job) => (
            <JobCard key={job.id} job={job} />
          ))}
        </div>
      )}
      <p className="sr-only">{meta.label}</p>
    </section>
  )
}

/** Desktop: quiet composer on the left, work gets the room. Mobile: one column. */
export function StudioPage({ kind, children }: { kind: JobKind; children: ReactNode }) {
  return (
    <div className="lg:grid lg:grid-cols-[21rem_minmax(0,1fr)] lg:items-start lg:gap-8">
      <div className="space-y-4 lg:sticky lg:top-20">
        <h1 className="px-0.5 text-[22px] font-semibold tracking-tight">{KIND_META[kind].title}</h1>
        {children}
      </div>
      <div className="mt-6 min-w-0 space-y-4 lg:mt-1">
        <ActiveJobs kind={kind} />
        <Gallery kind={kind} />
      </div>
    </div>
  )
}

/** Turn "again" into a pre-filled composer, references included. */
export function regenerate(setSeed: (seed: ComposerSeed | null) => void, job: GenJob): void {
  setSeed({
    kind: job.kind,
    params: { ...job.params },
    inputs: job.inputs.map((input) => ({ assetId: input.assetId, url: input.url, mime: input.mime, role: input.role }))
  })
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

export function useSeed(kind: JobKind, apply: (params: Record<string, unknown>, assets: AssetView[], roles: string[]) => void): void {
  const { seed, setSeed } = useJobs()
  useEffect(() => {
    if (seed === null || seed.kind !== kind) return
    const assets: AssetView[] = seed.inputs.map((input) => ({ assetId: input.assetId, url: input.url, name: input.role, mime: input.mime, bytes: 0 }))
    apply(seed.params, assets, seed.inputs.map((input) => input.role))
    setSeed(null)
    // The composer applies once per seed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed, kind])
}

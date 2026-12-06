import { useEffect } from 'react'
import { Link } from 'react-router'

import { useJobs, type ComposerSeed } from '@/lib/jobs'
import type { AssetView, GenJob, JobKind } from '@/lib/types'
import { JobCard } from './job-card'

export function ActiveJobs({ kind }: { kind: JobKind }) {
  const { jobs } = useJobs()
  const active = jobs.filter((job) => job.kind === kind && (job.status === 'queued' || job.status === 'loading_model' || job.status === 'running'))
  return (
    <div className="space-y-2">
      {active.map((job) => (
        <JobCard key={job.id} job={job} onRegenerate={() => undefined} />
      ))}
    </div>
  )
}

export function RecentJobs({ kind, limit = 4 }: { kind: JobKind; limit?: number }) {
  const { jobs, setSeed } = useJobs()
  const done = jobs.filter((job) => job.kind === kind && job.status === 'succeeded').slice(0, limit)
  if (done.length === 0) return null
  return (
    <div>
      <div className="mb-2 flex items-baseline justify-between">
        <h2 className="text-[13px] font-medium text-muted-foreground">最近</h2>
        <Link to={`/history?kind=${kind}`} className="text-xs text-muted-foreground hover:text-foreground">
          全部
        </Link>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
        {done.map((job) => (
          <JobCard key={job.id} job={job} compact onRegenerate={(target) => regenerate(setSeed, target)} />
        ))}
      </div>
    </div>
  )
}

/** Turn "again" into a pre-filled composer, references included. */
export function regenerate(setSeed: (seed: ComposerSeed | null) => void, job: GenJob): void {
  const params = { ...job.params }
  setSeed({
    kind: job.kind === 'video' && job.model === 'minimax-h3-ref2va' ? 'video' : job.kind,
    params: { ...params, model: job.model },
    inputs: job.inputs.map((input) => ({ assetId: input.assetId, url: input.url, mime: input.mime, role: input.role }))
  })
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

export function useSeed(kind: JobKind, apply: (params: Record<string, unknown>, inputs: AssetView[], roles: string[]) => void): void {
  const { seed, setSeed } = useJobs()
  useEffect(() => {
    if (seed === null || seed.kind !== kind) return
    const assets: AssetView[] = seed.inputs.map((input) => ({ assetId: input.assetId, url: input.url, name: input.role, mime: input.mime, bytes: 0 }))
    apply(seed.params, assets, seed.inputs.map((input) => input.role))
    setSeed(null)
    // The composer applies once per seed; setSeed is stable enough here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seed, kind])
}

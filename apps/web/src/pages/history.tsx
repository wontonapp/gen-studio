import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'

import { Spinner } from '@/components/button'
import { JobCard } from '@/components/job-card'
import { Search } from '@/components/icons'
import { api, humanError } from '@/lib/api'
import { useJobs } from '@/lib/jobs'
import { KIND_META } from '@/lib/meta'
import type { GenJob, JobKind } from '@/lib/types'
import { cn, dayLabel } from '@/lib/utils'

const KINDS = Object.keys(KIND_META) as JobKind[]

export function HistoryPage() {
  const [search, setSearch] = useSearchParams()
  const kind = (search.get('kind') as JobKind | null) ?? undefined
  const { jobs: liveJobs, removed } = useJobs()
  const [q, setQ] = useState('')
  const [jobs, setJobs] = useState<GenJob[]>([])
  const [next, setNext] = useState<number | null>(null)
  const [nextId, setNextId] = useState<string | null>(null)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError(null)
    const timer = setTimeout(() => {
      void api
        .jobs({ ...(kind === undefined ? {} : { kind }), q, limit: 20 })
        .then((page) => {
          if (!alive) return
          setJobs(page.jobs)
          setNext(page.nextBefore)
          setNextId(page.nextId ?? null)
        })
        .catch((cause) => {
          if (alive) setError(humanError(cause).message)
        })
        .finally(() => {
          if (alive) setLoading(false)
        })
    }, q === '' ? 0 : 250)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [kind, q])

  const merged = useMemo(() => {
    const map = new Map(jobs.map((job) => [job.id, job]))
    for (const job of liveJobs) if (map.has(job.id)) map.set(job.id, job)
    return [...map.values()].filter((job) => !removed.has(job.id)).sort((left, right) => right.createdAt - left.createdAt)
  }, [jobs, liveJobs, removed])

  const more = async (): Promise<void> => {
    if (next === null || loadingMore) return
    setLoadingMore(true)
    try {
      const page = await api.jobs({ ...(kind === undefined ? {} : { kind }), q, before: next, ...(nextId === null ? {} : { beforeId: nextId }), limit: 20 })
      setJobs((current) => [...current, ...page.jobs])
      setNext(page.nextBefore)
      setNextId(page.nextId ?? null)
    } catch (cause) {
      setError(humanError(cause).message)
    } finally {
      setLoadingMore(false)
    }
  }

  const groups = useMemo(() => {
    const map = new Map<string, GenJob[]>()
    for (const job of merged) {
      const label = dayLabel(job.createdAt)
      map.set(label, [...(map.get(label) ?? []), job])
    }
    return [...map.entries()]
  }, [merged])

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <h1 className="text-[22px] font-semibold tracking-tight">历史</h1>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={() => setSearch({})} className={cn('chip', kind === undefined && 'chip-on')}>
          全部
        </button>
        {KINDS.map((entry) => (
          <button key={entry} type="button" onClick={() => setSearch({ kind: entry })} className={cn('chip', kind === entry && 'chip-on')}>
            {KIND_META[entry].label}
          </button>
        ))}
      </div>
      <label className="flex h-10 w-full items-center gap-2 rounded-xl border border-border bg-card px-3 text-muted-foreground focus-within:border-ring">
        <Search size={15} />
        <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="搜作品描述" className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground" />
      </label>

      {error !== null ? <p className="text-sm text-destructive">{error}</p> : null}
      {loading ? (
        <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Spinner /> 正在读…
        </p>
      ) : merged.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-4 py-16 text-center">
          <p className="text-sm text-muted-foreground">{q === '' ? '还没有作品，回去做点东西吧。' : '没找到这段描述。'}</p>
        </div>
      ) : (
        groups.map(([label, entries]) => (
          <section key={label} className="space-y-2">
            <h2 className="pt-1 text-xs text-muted-foreground">{label}</h2>
            <div className="grid grid-cols-2 items-start gap-x-3 gap-y-5 sm:grid-cols-3 xl:grid-cols-4">
              {entries.map((job) => (
                <JobCard key={job.id} job={job} />
              ))}
            </div>
          </section>
        ))
      )}
      {next !== null ? (
        <div className="flex justify-center pb-2">
          <button type="button" onClick={() => void more()} className="h-9 rounded-md px-4 text-sm text-muted-foreground hover:bg-accent">
            加载更多
          </button>
        </div>
      ) : null}
    </div>
  )
}

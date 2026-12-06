import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Search } from 'lucide-react'

import { JobCard } from '@/components/job-card'
import { regenerate } from '@/components/feed'
import { Spinner } from '@/components/button'
import { api, humanError } from '@/lib/api'
import { useJobs } from '@/lib/jobs'
import { KIND_META } from '@/lib/meta'
import type { GenJob, JobKind } from '@/lib/types'
import { cn, dayLabel } from '@/lib/utils'

const KINDS = Object.keys(KIND_META) as JobKind[]

export function HistoryPage() {
  const [search, setSearch] = useSearchParams()
  const kind = (search.get('kind') as JobKind | null) ?? undefined
  const { setSeed } = useJobs()
  const [q, setQ] = useState('')
  const [jobs, setJobs] = useState<GenJob[]>([])
  const [next, setNext] = useState<number | null>(null)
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

  const more = async (): Promise<void> => {
    if (next === null) return
    try {
      const page = await api.jobs({ ...(kind === undefined ? {} : { kind }), q, before: next, limit: 20 })
      setJobs((current) => [...current, ...page.jobs])
      setNext(page.nextBefore)
    } catch (cause) {
      setError(humanError(cause).message)
    }
  }

  const groups = useMemo(() => {
    const map = new Map<string, GenJob[]>()
    for (const job of jobs) {
      const label = dayLabel(job.createdAt)
      map.set(label, [...(map.get(label) ?? []), job])
    }
    return [...map.entries()]
  }, [jobs])

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold tracking-tight">历史</h1>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setSearch({})} className={cn('chip', kind === undefined && 'chip-on')}>
          全部
        </button>
        {KINDS.map((entry) => (
          <button key={entry} type="button" onClick={() => setSearch({ kind: entry })} className={cn('chip', kind === entry && 'chip-on')}>
            {KIND_META[entry].label}
          </button>
        ))}
        <label className="ml-auto flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-muted-foreground focus-within:border-ring">
          <Search size={14} />
          <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="搜提示词" className="w-28 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground sm:w-40" />
        </label>
      </div>

      {error !== null ? <p className="text-sm text-destructive">{error}</p> : null}
      {loading ? (
        <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
          <Spinner /> 正在读…
        </p>
      ) : jobs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-4 py-12 text-center">
          <p className="text-sm text-muted-foreground">{q === '' ? '还没有作品，回去做点东西吧。' : '没找到匹配的提示词。'}</p>
        </div>
      ) : (
        groups.map(([label, entries]) => (
          <section key={label} className="space-y-2">
            <h2 className="pt-1 text-xs text-muted-foreground">{label}</h2>
            <div className="grid items-start gap-2 sm:grid-cols-2">
              {entries.map((job) => (
                <JobCard
                  key={job.id}
                  job={job}
                  onRegenerate={(target) => {
                    regenerate(setSeed, target)
                    window.scrollTo({ top: 0 })
                  }}
                />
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

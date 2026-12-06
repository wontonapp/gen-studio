import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { ApiError, api, getToken, humanError, setToken, tokenQuery } from './api'
import { isActive, type GenJob, type JobKind, type ModelsView } from './types'

export interface ComposerSeed {
  kind: JobKind
  params: Record<string, unknown>
  inputs: { assetId: string; url: string; mime: string; role: string }[]
}

interface JobsState {
  jobs: GenJob[]
  models: ModelsView | null
  loading: boolean
  error: string | null
  seed: ComposerSeed | null
  setSeed: (seed: ComposerSeed | null) => void
  refresh: () => Promise<void>
  submit: (kind: JobKind, payload: Record<string, unknown>) => Promise<GenJob>
  cancel: (id: string) => Promise<void>
  remove: (id: string) => Promise<void>
  apply: (job: GenJob) => void
}

const JobsContext = createContext<JobsState | null>(null)

export function JobsProvider({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<GenJob[]>([])
  const [models, setModels] = useState<ModelsView | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [seed, setSeed] = useState<ComposerSeed | null>(null)
  const sources = useRef(new Map<string, EventSource>())
  const mounted = useRef(true)

  const apply = useCallback((job: GenJob) => {
    setJobs((current) => {
      const index = current.findIndex((entry) => entry.id === job.id)
      if (index === -1) return [job, ...current]
      const next = current.slice()
      next[index] = job
      return next
    })
  }, [])

  const refresh = useCallback(async () => {
    try {
      const [page, modelView] = await Promise.all([api.jobs({ limit: 24 }), api.models()])
      if (!mounted.current) return
      setJobs((current) => {
        const map = new Map(page.jobs.map((job) => [job.id, job]))
        for (const job of current) if (!map.has(job.id)) map.set(job.id, job)
        return [...map.values()].sort((left, right) => right.createdAt - left.createdAt).slice(0, 40)
      })
      setModels(modelView)
      setError(null)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        setToken(null)
        window.location.reload()
        return
      }
      if (mounted.current) setError(humanError(cause).message)
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    void refresh()
    const timer = setInterval(() => void refresh(), 20_000)
    return () => {
      mounted.current = false
      clearInterval(timer)
      for (const source of sources.current.values()) source.close()
      sources.current.clear()
    }
  }, [refresh])

  const activeKey = jobs
    .filter((job) => isActive(job.status))
    .map((job) => job.id)
    .sort()
    .join(',')

  useEffect(() => {
    const wanted = new Set(activeKey === '' ? [] : activeKey.split(','))
    for (const [id, source] of sources.current) {
      if (!wanted.has(id)) {
        source.close()
        sources.current.delete(id)
      }
    }
    for (const id of wanted) {
      if (sources.current.has(id)) continue
      const source = new EventSource(`/api/jobs/${id}/events${tokenQuery()}`)
      source.addEventListener('job', (event) => {
        try {
          apply(JSON.parse((event as MessageEvent<string>).data) as GenJob)
        } catch {
          // A truncated event is corrected by the next poll.
        }
      })
      source.addEventListener('error', () => {
        void api.job(id).then(apply).catch(() => undefined)
      })
      sources.current.set(id, source)
    }
  }, [activeKey, apply])

  const submit = useCallback(async (kind: JobKind, payload: Record<string, unknown>) => {
    const job = await api[kind === 'image' ? 'image' : kind](kind === 'image' ? payload : payload) as GenJob
    apply(job)
    return job
  }, [apply])

  const cancel = useCallback(async (id: string) => {
    apply(await api.cancel(id))
  }, [apply])

  const remove = useCallback(async (id: string) => {
    await api.remove(id)
    setJobs((current) => current.filter((job) => job.id !== id))
  }, [])

  const value = useMemo(
    () => ({ jobs, models, loading, error, seed, setSeed, refresh, submit, cancel, remove, apply }),
    [jobs, models, loading, error, seed, refresh, submit, cancel, remove, apply]
  )
  return <JobsContext.Provider value={value}>{children}</JobsContext.Provider>
}

export function useJobs(): JobsState {
  const value = useContext(JobsContext)
  if (!value) throw new Error('useJobs outside JobsProvider')
  return value
}

export function useModel(kind: JobKind) {
  const { models } = useJobs()
  if (models === null) return { available: false, online: false, queueDepth: 0 }
  const specs = models.models.filter((model) => model.kind === kind)
  return {
    available: specs.some((model) => model.available),
    online: specs.some((model) => model.available || model.onlineWorkers > 0),
    queueDepth: specs.reduce((sum, model) => sum + model.queueDepth, 0)
  }
}

/** The token must survive EventSource, which cannot set headers. */
export function eventUrl(id: string): string {
  return `/api/jobs/${id}/events${getToken() === null ? '' : tokenQuery()}`
}

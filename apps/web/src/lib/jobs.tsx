import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import { ApiError, api, expireSession, humanError, onUnauthorized, setToken, streamEvents } from './api'
import { isActive, type GenJob, type JobKind, type ModelsView } from './types'

export interface ComposerSeed {
  kind: JobKind
  model: string
  params: Record<string, unknown>
  inputs: { assetId: string; url: string; mime: string; role: string }[]
}

export interface FeedError {
  message: string
  code: string
  status: number
}

interface JobsState {
  jobs: GenJob[]
  models: ModelsView | null
  loading: boolean
  error: FeedError | null
  seed: ComposerSeed | null
  authMode: 'token' | 'none'
  removed: Set<string>
  setSeed: (seed: ComposerSeed | null) => void
  refresh: () => Promise<void>
  submit: (kind: JobKind, payload: Record<string, unknown>) => Promise<GenJob>
  cancel: (id: string) => Promise<void>
  remove: (id: string) => Promise<void>
  apply: (job: GenJob) => void
  logout: () => void
}

const JobsContext = createContext<JobsState | null>(null)
const RANK = { queued: 0, assigned: 1, loading_model: 2, running: 3, uploading: 4, cancelling: 5, succeeded: 6, failed: 6, cancelled: 6 }
const TERMINAL = new Set(['succeeded', 'failed', 'cancelled'])

function fresh(url: string): boolean {
  const exp = Number(new URLSearchParams(url.split('?')[1] ?? '').get('exp'))
  return Number.isFinite(exp) && exp * 1000 - Date.now() > 300_000
}

function keepUrls(previous: GenJob, next: GenJob): GenJob {
  if (previous.outputs.length !== next.outputs.length) return next
  const outputs = next.outputs.map((output, index) => {
    const old = previous.outputs[index]
    return old !== undefined && old.assetId === output.assetId && fresh(old.url) ? { ...output, url: old.url, ...(old.posterUrl === undefined || !fresh(old.posterUrl) ? {} : { posterUrl: old.posterUrl }) } : output
  })
  return { ...next, outputs }
}

/** Terminal wins; active states only move forward. */
export function mergeJob(previous: GenJob, next: GenJob): GenJob {
  if (TERMINAL.has(previous.status)) {
    if (!TERMINAL.has(next.status)) return previous
    return next.status === previous.status ? keepUrls(previous, next) : previous
  }
  if (!TERMINAL.has(next.status) && (RANK[next.status] < RANK[previous.status] || (RANK[next.status] === RANK[previous.status] && next.progress < previous.progress))) {
    return {...previous, progress: Math.max(previous.progress, next.progress)}
  }
  return TERMINAL.has(next.status) ? keepUrls(previous, next) : next
}

export function JobsProvider({ children, authMode }: { children: ReactNode; authMode: 'token' | 'none' }) {
  const [jobs, setJobs] = useState<GenJob[]>([])
  const [models, setModels] = useState<ModelsView | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<FeedError | null>(null)
  const [seed, setSeed] = useState<ComposerSeed | null>(null)
  const [removed, setRemoved] = useState<Set<string>>(new Set())
  const sources = useRef(new Map<string, AbortController>())
  const mounted = useRef(true)
  const removedRef = useRef(removed)
  removedRef.current = removed

  const apply = useCallback((job: GenJob) => {
    if (removedRef.current.has(job.id)) return
    setJobs((current) => {
      const index = current.findIndex((entry) => entry.id === job.id)
      if (index === -1) return [job, ...current].sort((left, right) => right.createdAt - left.createdAt).slice(0, 40)
      const next = current.slice()
      next[index] = mergeJob(current[index]!, job)
      return next
    })
  }, [])

  const refresh = useCallback(async () => {
    try {
      const [page, modelView] = await Promise.all([api.jobs({ limit: 24 }), api.models()])
      if (!mounted.current) return
      setJobs((current) => {
        const map = new Map(current.map((job) => [job.id, job]))
        for (const job of page.jobs) if (!removedRef.current.has(job.id)) map.set(job.id, map.has(job.id) ? mergeJob(map.get(job.id)!, job) : job)
        return [...map.values()].sort((left, right) => right.createdAt - left.createdAt).slice(0, 40)
      })
      setModels(modelView)
      setError(null)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) return
      if (mounted.current) setError(humanError(cause))
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    void refresh()
    const timer = setInterval(() => void refresh(), 20_000)
    const off = onUnauthorized(() => {
      setToken(null)
      for (const controller of sources.current.values()) controller.abort()
      sources.current.clear()
      setJobs([])
      setModels(null)
    })
    return () => {
      mounted.current = false
      clearInterval(timer)
      off()
      for (const controller of sources.current.values()) controller.abort()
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
    for (const [id, controller] of sources.current) {
      if (!wanted.has(id)) {
        controller.abort()
        sources.current.delete(id)
      }
    }
    for (const id of wanted) {
      if (sources.current.has(id)) continue
      const controller = new AbortController()
      sources.current.set(id, controller)
      void (async () => {
        while (!controller.signal.aborted) {
          try {
            await streamEvents(id, controller.signal, apply)
          } catch {
            if (controller.signal.aborted) return
            await api.job(id).then(apply).catch(() => undefined)
          }
          await new Promise((resolve) => setTimeout(resolve, 1_000))
        }
      })()
    }
  }, [activeKey, apply])

  const submit = useCallback(async (kind: JobKind, payload: Record<string, unknown>) => {
    const job = await api[kind](payload)
    apply(job)
    return job
  }, [apply])

  const cancel = useCallback(async (id: string) => {
    apply(await api.cancel(id))
  }, [apply])

  const remove = useCallback(async (id: string) => {
    await api.remove(id)
    setRemoved((current) => new Set(current).add(id))
    setJobs((current) => current.filter((job) => job.id !== id))
    sources.current.get(id)?.abort()
    sources.current.delete(id)
  }, [])

  const logout = useCallback(() => {
    expireSession()
    for (const controller of sources.current.values()) controller.abort()
    sources.current.clear()
    setJobs([])
    setModels(null)
    setSeed(null)
    setError(null)
  }, [])

  const value = useMemo(
    () => ({ jobs, models, loading, error, seed, authMode, removed, setSeed, refresh, submit, cancel, remove, apply, logout }),
    [jobs, models, loading, error, seed, authMode, removed, refresh, submit, cancel, remove, apply, logout]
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
  if (models === null) return { available: false, online: false, dispatchOk: true, queueDepth: 0 }
  const specs = models.models.filter((model) => model.kind === kind)
  return {
    available: specs.some((model) => model.available),
    online: specs.some((model) => model.available || model.onlineWorkers > 0),
    dispatchOk: models.dispatchOk,
    queueDepth: specs.reduce((sum, model) => sum + model.queueDepth, 0)
  }
}

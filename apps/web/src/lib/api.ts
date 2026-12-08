import type { AssetView, ConfigView, GenJob, JobKind, JobStatus, ModelsView } from './types'

const TOKEN_KEY = 'studio-token'

function storedToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

let token: string | null = typeof localStorage === 'undefined' ? null : storedToken()

export class ApiError extends Error {
  readonly status: number
  readonly code: string

  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export function getToken(): string | null {
  return token
}

export function setToken(next: string | null): void {
  token = next
  try {
    if (next === null) localStorage.removeItem(TOKEN_KEY)
    else localStorage.setItem(TOKEN_KEY, next)
  } catch {
    // Private mode can make storage unavailable; the in-memory token still works.
  }
}

const unauthorizedListeners = new Set<() => void>()

export function onUnauthorized(listener: () => void): () => void {
  unauthorizedListeners.add(listener)
  return () => unauthorizedListeners.delete(listener)
}

export function expireSession(): void {
  expire()
}

function expire(): void {
  setToken(null)
  for (const listener of unauthorizedListeners) listener()
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers)
  if (token !== null) headers.set('authorization', `Bearer ${token}`)
  if (init.body !== undefined && !(init.body instanceof FormData)) headers.set('content-type', 'application/json')
  let response: Response
  try {
    response = await fetch(path, { ...init, headers })
  } catch {
    throw new ApiError(0, 'network', '网络断了，检查一下连接')
  }
  if (response.status === 204) return undefined as T
  const body = (await response.json().catch(() => undefined)) as
    | { error?: { code?: string; message?: string } }
    | undefined
  if (!response.ok) {
    const code = body?.error?.code ?? `http_${response.status}`
    if (response.status === 401) expire()
    throw new ApiError(response.status, code, body?.error?.message ?? `出错了（${response.status}）`)
  }
  return body as T
}

export async function streamEvents(id: string, signal: AbortSignal, onJob: (job: GenJob) => void): Promise<void> {
  const headers: Record<string, string> = { accept: 'text/event-stream' }
  if (token !== null) headers.authorization = `Bearer ${token}`
  const response = await fetch(`/api/jobs/${id}/events`, { headers, signal })
  if (!response.ok || response.body === null) throw new ApiError(response.status, `http_${response.status}`, '进度连接断了')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) return
    buffer += decoder.decode(value, { stream: true })
    for (;;) {
      const split = buffer.indexOf('\n\n')
      if (split === -1) break
      const chunk = buffer.slice(0, split)
      buffer = buffer.slice(split + 2)
      const data = chunk.split('\n').find((line) => line.startsWith('data: '))
      if (data !== undefined) onJob(JSON.parse(data.slice(6)) as GenJob)
    }
  }
}

export const api = {
  config: () => request<ConfigView>('/api/config'),
  models: () => request<ModelsView>('/api/models'),
  jobs: (params: { kind?: JobKind; status?: JobStatus; q?: string; before?: number; beforeId?: string; limit?: number } = {}) => {
    const search = new URLSearchParams()
    if (params.kind !== undefined) search.set('kind', params.kind)
    if (params.status !== undefined) search.set('status', params.status)
    if (params.q !== undefined && params.q !== '') search.set('q', params.q)
    if (params.before !== undefined) search.set('before', String(params.before))
    if (params.beforeId !== undefined) search.set('beforeId', params.beforeId)
    if (params.limit !== undefined) search.set('limit', String(params.limit))
    const query = search.toString()
    return request<{ jobs: GenJob[]; nextBefore: number | null; nextId: string | null }>(`/api/jobs${query === '' ? '' : `?${query}`}`)
  },
  job: (id: string) => request<GenJob>(`/api/jobs/${id}`),
  cancel: (id: string) => request<GenJob>(`/api/jobs/${id}/cancel`, { method: 'POST' }),
  remove: (id: string) => request<void>(`/api/jobs/${id}`, { method: 'DELETE' }),
  upload: async (file: File) => {
    const form = new FormData()
    form.append('file', file)
    return request<AssetView>('/api/assets', { method: 'POST', body: form })
  },
  image: (body: Record<string, unknown>) => request<GenJob>('/v1/images/generations', { method: 'POST', body: JSON.stringify(body), headers: { prefer: 'respond-async' } }),
  edit: async (body: Record<string, unknown>, images: AssetView[]) => {
    const blobs: { blob: Blob; name: string }[] = []
    for (const image of images) {
      const headers: Record<string, string> = token === null ? {} : { authorization: `Bearer ${token}` }
      let response: Response
      try {
        response = await fetch(`/api/assets/${encodeURIComponent(image.assetId)}`, { headers })
      } catch {
        throw new ApiError(0, 'network', '网络断了，检查一下连接')
      }
      if (response.status === 401) expire()
      if (!response.ok) {
        const error = (await response.json().catch(() => undefined)) as { error?: { code?: string; message?: string } } | undefined
        throw new ApiError(response.status, error?.error?.code ?? `http_${response.status}`, error?.error?.message ?? '参考图过期了，重新选一张')
      }
      blobs.push({ blob: await response.blob(), name: image.name })
    }
    const form = new FormData()
    for (const [key, value] of Object.entries(body)) if (value !== undefined && value !== '') form.append(key, String(value))
    for (const file of blobs) form.append('image[]', file.blob, file.name)
    return request<GenJob>('/v1/images/edits', { method: 'POST', body: form, headers: { prefer: 'respond-async' } })
  },
  video: (body: Record<string, unknown>) => request<GenJob>('/v1/videos/generations', { method: 'POST', body: JSON.stringify(body) }),
  music: (body: Record<string, unknown>) => request<GenJob>('/v1/music/generations', { method: 'POST', body: JSON.stringify(body) }),
  upscale: (body: Record<string, unknown>) => request<GenJob>('/v1/upscale', { method: 'POST', body: JSON.stringify(body) })
}

const HUMAN: Record<string, string> = {
  queue_full: '排队满了，等一个任务跑完再交',
  model_offline: '这个模型现在没上线',
  upstream_error: '调度器出了点问题',
  content_rejected: '内容被模型拒了，换个说法或参考图再试',
  unauthorized: '口令不对',
  network: '网络断了',
  timeout: '跑太久了，稍后再试',
  url_expired: '这个链接过期了，刷新页面',
  http_413: '文件太大，换个小一点的',
  model_error: '模型出错了'
}

export function humanError(error: unknown): { message: string; code: string; status: number } {
  if (error instanceof ApiError) {
    if (error.code === 'invalid_params' && error.message !== '' && !error.message.startsWith('出错了')) {
      return { message: error.message, code: error.code, status: error.status }
    }
    if (error.code === 'invalid_params' && (error.message === '' || error.message.startsWith('出错了'))) return { message: '参数不对', code: error.code, status: error.status }
    return { message: HUMAN[error.code] ?? error.message, code: error.code, status: error.status }
  }
  return { message: error instanceof Error ? error.message : String(error), code: 'unknown', status: 0 }
}

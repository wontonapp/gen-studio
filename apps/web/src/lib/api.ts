import type { AssetView, ConfigView, GenJob, JobKind, JobStatus, ModelsView } from './types'

const TOKEN_KEY = 'studio-token'
let token = typeof localStorage === 'undefined' ? null : localStorage.getItem(TOKEN_KEY)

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
  if (next === null) localStorage.removeItem(TOKEN_KEY)
  else localStorage.setItem(TOKEN_KEY, next)
}

export function tokenQuery(): string {
  return token === null ? '' : `?token=${encodeURIComponent(token)}`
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
    throw new ApiError(response.status, code, body?.error?.message ?? `出错了（${response.status}）`)
  }
  return body as T
}

export const api = {
  config: () => request<ConfigView>('/api/config'),
  models: () => request<ModelsView>('/api/models'),
  jobs: (params: { kind?: JobKind; status?: JobStatus; q?: string; before?: number; limit?: number } = {}) => {
    const search = new URLSearchParams()
    if (params.kind !== undefined) search.set('kind', params.kind)
    if (params.status !== undefined) search.set('status', params.status)
    if (params.q !== undefined && params.q !== '') search.set('q', params.q)
    if (params.before !== undefined) search.set('before', String(params.before))
    if (params.limit !== undefined) search.set('limit', String(params.limit))
    const query = search.toString()
    return request<{ jobs: GenJob[]; nextBefore: number | null }>(`/api/jobs${query === '' ? '' : `?${query}`}`)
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
    const form = new FormData()
    for (const [key, value] of Object.entries(body)) if (value !== undefined && value !== '') form.append(key, String(value))
    for (const image of images) {
      const blob = await (await fetch(image.url)).blob()
      form.append('image[]', blob, image.name)
    }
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
  invalid_params: '参数不对',
  unauthorized: '访问令牌不对',
  network: '网络断了',
  model_error: '模型出错了'
}

export function humanError(error: unknown): { message: string; code: string; status: number } {
  if (error instanceof ApiError) {
    return { message: HUMAN[error.code] ?? error.message, code: error.code, status: error.status }
  }
  return { message: error instanceof Error ? error.message : String(error), code: 'unknown', status: 0 }
}

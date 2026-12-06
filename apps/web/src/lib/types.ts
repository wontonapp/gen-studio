export type JobKind = 'image' | 'video' | 'music' | 'upscale'
export type JobStatus = 'queued' | 'loading_model' | 'running' | 'succeeded' | 'failed' | 'cancelled'

export interface Output {
  assetId: string
  url: string
  posterUrl?: string
  mime: string
  bytes: number
  width?: number
  height?: number
  durationSec?: number
}

export interface JobInput {
  assetId: string
  url: string
  role: string
  mime: string
}

export interface GenJob {
  id: string
  kind: JobKind
  model: string
  status: JobStatus
  queuePosition?: number
  estimatedWaitSec?: number
  progress: number
  stageMessage?: string
  params: Record<string, unknown>
  inputs: JobInput[]
  outputs: Output[]
  error?: { code: string; message: string }
  createdAt: number
  finishedAt?: number
}

export interface AssetView {
  assetId: string
  name: string
  url: string
  mime: string
  bytes: number
  width?: number
  height?: number
  durationSec?: number
}

export interface ModelView {
  id: string
  kind: JobKind
  name: string
  onlineWorkers: number
  queueDepth: number
  available: boolean
}

export interface ModelsView {
  dispatchOk: boolean
  models: ModelView[]
}

export interface ConfigView {
  authMode: 'token' | 'none'
}

export function isActive(status: JobStatus): boolean {
  return status === 'queued' || status === 'loading_model' || status === 'running'
}

export function isTerminal(status: JobStatus): boolean {
  return status === 'succeeded' || status === 'failed' || status === 'cancelled'
}

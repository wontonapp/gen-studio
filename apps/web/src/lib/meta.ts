import { Clapperboard, History, Image, Maximize2, Music, type LucideIcon } from 'lucide-react'

import type { JobKind } from './types'

export interface KindMeta {
  label: string
  path: string
  icon: LucideIcon
  title: string
}

export const KIND_META: Record<JobKind, KindMeta> = {
  image: { label: '图片', path: '/', icon: Image, title: '做一张图' },
  video: { label: '视频', path: '/video', icon: Clapperboard, title: '做一段视频' },
  music: { label: '音乐', path: '/music', icon: Music, title: '做一首音乐' },
  upscale: { label: '放大', path: '/upscale', icon: Maximize2, title: '把画面变清晰' }
}

export const HISTORY_META: KindMeta = { label: '历史', path: '/history', icon: History, title: '历史' }

export const MODEL_NAMES: Record<string, string> = {
  'minimax-h3-image': 'H3 图片',
  'minimax-h3-fl2va': 'H3 首尾帧视频',
  'minimax-h3-ref2va': 'H3 参考图视频',
  'minimax-music3': 'Music 3',
  seedvr2: 'SeedVR2'
}

export const ERROR_LABELS: Record<string, string> = {
  content_rejected: '内容被拒',
  invalid_params: '参数不对',
  timeout: '超时',
  model_error: '模型出错',
  upstream_error: '调度出错',
  cancelled: '已取消',
  queue_full: '排队满',
  model_offline: '模型离线',
  unauthorized: '没登录'
}

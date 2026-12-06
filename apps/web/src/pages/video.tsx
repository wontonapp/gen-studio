import { useState } from 'react'

import { Composer } from '@/components/composer'
import { ActiveJobs, RecentJobs, useSeed } from '@/components/feed'
import { Field, Segmented, Switch } from '@/components/controls'
import { Uploader, usePicked } from '@/components/uploader'
import { api, humanError } from '@/lib/api'
import { useJobs, useModel } from '@/lib/jobs'
import { KIND_META } from '@/lib/meta'
import type { ModelView } from '@/lib/types'

export function VideoPage() {
  const { apply, models } = useJobs()
  const model = useModel('video')
  const [mode, setMode] = useState<'fl2va' | 'ref2va'>('fl2va')
  const [prompt, setPrompt] = useState('')
  const [duration, setDuration] = useState(6)
  const [resolution, setResolution] = useState<'720p' | '1080p'>('720p')
  const [audio, setAudio] = useState(true)
  const [seed, setSeed] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const first = usePicked(1, 'image/png,image/jpeg,image/webp')
  const last = usePicked(1, 'image/png,image/jpeg,image/webp')
  const refs = usePicked(4, 'image/png,image/jpeg,image/webp')

  const activeModel = mode === 'fl2va' ? 'minimax-h3-fl2va' : 'minimax-h3-ref2va'
  const spec: ModelView | undefined = models?.models.find((entry) => entry.id === activeModel)

  useSeed('video', (params, assets, roles) => {
    setMode(params.model === 'minimax-h3-ref2va' ? 'ref2va' : 'fl2va')
    setPrompt(typeof params.prompt === 'string' ? params.prompt : '')
    setDuration(typeof params.duration_sec === 'number' ? params.duration_sec : 6)
    setResolution(params.resolution === '1080p' ? '1080p' : '720p')
    setAudio(params.with_audio !== false)
    setSeed(typeof params.seed === 'number' ? String(params.seed) : '')
    const byRole = (role: string): typeof assets => assets.filter((_, index) => roles[index] === role)
    first.restore(byRole('first_frame'))
    last.restore(byRole('last_frame'))
    refs.restore(assets.filter((_, index) => roles[index]?.startsWith('reference_')))
  })

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const body: Record<string, unknown> = {
        model: activeModel,
        prompt,
        duration_sec: duration,
        resolution,
        with_audio: audio,
        ...(seed === '' ? {} : { seed: Number(seed) })
      }
      if (mode === 'fl2va') {
        const frame = first.items[0]
        if (frame === undefined) throw new Error('先放一张首帧图')
        body.first_frame_asset_id = frame.asset.assetId
        const ending = last.items[0]
        if (ending !== undefined) body.last_frame_asset_id = ending.asset.assetId
      } else {
        if (refs.items.length === 0) throw new Error('至少放一张参考图')
        body.reference_asset_ids = refs.items.map((item) => item.asset.assetId)
      }
      apply(await api.video(body))
      if (mode === 'fl2va') {
        first.clear()
        last.clear()
      } else {
        refs.clear()
      }
      setPrompt('')
    } catch (cause) {
      setError(humanError(cause).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold tracking-tight">{KIND_META.video.title}</h1>
      <Composer
        prompt={prompt}
        onPrompt={setPrompt}
        placeholder="描述镜头里发生什么。比如：她抬头看向镜头，风把头发吹起来"
        examples={['海浪拍在礁石上', '小猫伸懒腰']}
        onSubmit={() => void submit()}
        busy={busy}
        disabled={!model.available || first.busy || last.busy || refs.busy}
        error={error}
        advanced={
          <Field label="种子">
            <input className="field" inputMode="numeric" placeholder="随机" value={seed} onChange={(event) => setSeed(event.target.value.replace(/\D/g, ''))} />
          </Field>
        }
      >
        <Field label="方式">
          <Segmented
            value={mode}
            options={[
              { value: 'fl2va', label: '首尾帧' },
              { value: 'ref2va', label: '参考图' }
            ]}
            onChange={setMode}
            disabled={busy}
          />
        </Field>
        {mode === 'fl2va' ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label="第一帧" hint="必填">
              <Uploader items={first.items} onAdd={(files) => void first.add(files)} onRemove={first.remove} accept={first.accept} max={1} busy={first.busy} label="首帧" />
            </Field>
            <Field label="最后一帧" hint="可选">
              <Uploader items={last.items} onAdd={(files) => void last.add(files)} onRemove={last.remove} accept={last.accept} max={1} busy={last.busy} label="尾帧" />
            </Field>
          </div>
        ) : (
          <Field label="参考图" hint="1–4 张">
            <Uploader items={refs.items} onAdd={(files) => void refs.add(files)} onRemove={refs.remove} accept={refs.accept} max={4} busy={refs.busy} label="参考图" />
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="时长">
            <Segmented value={duration} options={[{ value: 3, label: '3 秒' }, { value: 6, label: '6 秒' }, { value: 10, label: '10 秒' }]} onChange={setDuration} disabled={busy} />
          </Field>
          <Field label="清晰度">
            <Segmented value={resolution} options={[{ value: '720p', label: '720p' }, { value: '1080p', label: '1080p' }]} onChange={setResolution} disabled={busy} />
          </Field>
        </div>
        <Switch checked={audio} onChange={setAudio} label="带声音" disabled={busy} />
      </Composer>
      {spec !== undefined && !spec.available ? <p className="-mt-2 text-[13px] text-muted-foreground">这个模式现在没上线。</p> : null}
      <ActiveJobs kind="video" />
      <RecentJobs kind="video" />
    </div>
  )
}

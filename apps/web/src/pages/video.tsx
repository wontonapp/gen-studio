import { useState } from 'react'

import { Composer } from '@/components/composer'
import { Field, Segmented, Switch } from '@/components/controls'
import { StudioPage, useSeed } from '@/components/feed'
import { Uploader, usePicked } from '@/components/uploader'
import { api, humanError } from '@/lib/api'
import { useJobs, useModel } from '@/lib/jobs'
import type { ModelView } from '@/lib/types'

export function VideoPage() {
  const { apply, models, loading, refresh } = useJobs()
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

  useSeed('video', (params, assets, roles, model) => {
    setMode(model === 'minimax-h3-ref2va' ? 'ref2va' : 'fl2va')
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
    setError(null)
    if (mode === 'fl2va' && first.items.length === 0) {
      setError('先放一张首帧图')
      return
    }
    if (mode === 'ref2va' && refs.items.length === 0) {
      setError('先放一张参考图')
      return
    }
    setBusy(true)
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
        body.first_frame_asset_id = first.items[0]!.asset.assetId
        const ending = last.items[0]
        if (ending !== undefined) body.last_frame_asset_id = ending.asset.assetId
      } else {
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
    <StudioPage kind="video">
      <Composer
        prompt={prompt}
        onPrompt={setPrompt}
        placeholder="描述镜头里发生什么。比如：她抬头看向镜头，风把头发吹起来"
        examples={['海浪拍在礁石上', '小猫伸懒腰']}
        onSubmit={() => void submit()}
        busy={busy}
        disabled={!spec?.available || first.busy || last.busy || refs.busy}
        error={error}
        status={loading || models === null ? '正在连接…' : !model.dispatchOk ? '调度器暂时不可用' : !spec?.available ? '这个方式现在还没上线' : '正在上传…'}
        onRetry={() => void refresh()}
        submitLabel="生成视频"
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
              { value: 'fl2va', label: '首帧到尾帧' },
              { value: 'ref2va', label: '参考图' }
            ]}
            onChange={setMode}
            disabled={busy}
          />
        </Field>
        {mode === 'fl2va' ? (
          <div className="grid grid-cols-2 gap-3">
            <Field label="首帧" hint="必填">
              <Uploader items={first.items} onAdd={(files) => void first.add(files)} onRemove={first.remove} accept={first.accept} max={1} busy={first.busy} label="首帧" />
              {first.error !== null ? <p className="text-[13px] text-destructive">{first.error}</p> : null}
            </Field>
            <Field label="尾帧" hint="可选">
              <Uploader items={last.items} onAdd={(files) => void last.add(files)} onRemove={last.remove} accept={last.accept} max={1} busy={last.busy} label="尾帧" />
              {last.error !== null ? <p className="text-[13px] text-destructive">{last.error}</p> : null}
            </Field>
          </div>
        ) : (
          <Field label="参考图" hint="1–4 张">
            <Uploader items={refs.items} onAdd={(files) => void refs.add(files)} onRemove={refs.remove} accept={refs.accept} max={4} busy={refs.busy} label="加图" />
            {refs.error !== null ? <p className="text-[13px] text-destructive">{refs.error}</p> : null}
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="时长">
            <Segmented value={duration} options={[{ value: 3, label: '3 秒' }, { value: 6, label: '6 秒' }, { value: 10, label: '10 秒' }]} onChange={setDuration} disabled={busy} />
          </Field>
          <Field label="清晰度">
            <Segmented value={resolution} options={[{ value: '720p', label: '普通' }, { value: '1080p', label: '高清' }]} onChange={setResolution} disabled={busy} />
          </Field>
        </div>
        <Switch checked={audio} onChange={setAudio} label="带声音" disabled={busy} />
      </Composer>
      {spec !== undefined && !spec.available ? <p className="px-1 text-[13px] text-muted-foreground">这个方式现在还没上线。</p> : null}
    </StudioPage>
  )
}

import { useState } from 'react'

import { Composer } from '@/components/composer'
import { ActiveJobs, RecentJobs, useSeed } from '@/components/feed'
import { Field, Segmented } from '@/components/controls'
import { Uploader, usePicked } from '@/components/uploader'
import { api, humanError } from '@/lib/api'
import { useJobs, useModel } from '@/lib/jobs'
import { KIND_META } from '@/lib/meta'

export function UpscalePage() {
  const { apply } = useJobs()
  const model = useModel('upscale')
  const [prompt, setPrompt] = useState('')
  const [scale, setScale] = useState(2)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const picker = usePicked(1, 'image/png,image/jpeg,image/webp,video/mp4,video/webm')

  useSeed('upscale', (_params, assets) => {
    picker.restore(assets)
  })

  const submit = async (): Promise<void> => {
    const input = picker.items[0]
    if (input === undefined) {
      setError('先放一张图或一段视频')
      return
    }
    setBusy(true)
    setError(null)
    try {
      apply(await api.upscale({ input_asset_id: input.asset.assetId, scale, ...(prompt.trim() === '' ? {} : { prompt }) }))
      picker.clear()
    } catch (cause) {
      setError(humanError(cause).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold tracking-tight">{KIND_META.upscale.title}</h1>
      <Composer
        prompt={prompt}
        onPrompt={setPrompt}
        placeholder="想让它看起来怎么样？可以不写，比如：更清晰，保留细节"
        onSubmit={() => void submit()}
        busy={busy}
        disabled={!model.available || picker.busy}
        error={error}
        promptOptional
        submitLabel="开始放大"
      >
        <Field label="要放大的文件" hint="图片或视频">
          <Uploader items={picker.items} onAdd={(files) => void picker.add(files)} onRemove={picker.remove} accept={picker.accept} max={1} busy={picker.busy} label="选择" />
          {picker.error !== null ? <p className="text-[13px] text-destructive">{picker.error}</p> : null}
        </Field>
        <Field label="倍数">
          <Segmented value={scale} options={[{ value: 2, label: '2 倍' }, { value: 4, label: '4 倍' }]} onChange={setScale} disabled={busy} />
        </Field>
      </Composer>
      {!model.available ? <p className="-mt-2 text-[13px] text-muted-foreground">放大模型还没上线。</p> : null}
      <ActiveJobs kind="upscale" />
      <RecentJobs kind="upscale" />
    </div>
  )
}

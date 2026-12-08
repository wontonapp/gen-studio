import { useState } from 'react'

import { Composer } from '@/components/composer'
import { Field, Segmented } from '@/components/controls'
import { StudioPage, useSeed } from '@/components/feed'
import { Uploader, usePicked } from '@/components/uploader'
import { api, humanError } from '@/lib/api'
import { useJobs, useModel } from '@/lib/jobs'

export function UpscalePage() {
  const { apply, models, loading } = useJobs()
  const model = useModel('upscale')
  const [prompt, setPrompt] = useState('')
  const [scale, setScale] = useState(2)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const picker = usePicked(1, 'image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime')

  useSeed('upscale', (params, assets) => {
    setScale(params.scale === 4 ? 4 : 2)
    picker.restore(assets)
  })

  const submit = async (): Promise<void> => {
    if (busy) return
    const input = picker.items[0]
    if (input === undefined) {
      setError('先选一张图或一段视频')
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
    <StudioPage kind="upscale">
      <Composer
        prompt={prompt}
        onPrompt={setPrompt}
        placeholder="想让它看起来怎么样？比如：更清晰，保留细节"
        onSubmit={() => void submit()}
        busy={busy}
        disabled={!model.available || picker.busy}
        error={error}
        status={loading || models === null ? '正在连接…' : !model.dispatchOk ? '调度器暂时不可用' : !model.available ? '模型没上线' : '正在上传…'}
        onRetry={() => void submit()}
        promptOptional
        submitLabel="让画质变清晰"
        top={
          <Field label="要处理的图片或视频">
            <Uploader
              items={picker.items}
              onAdd={(files) => void picker.add(files)}
              onRemove={picker.remove}
              accept={picker.accept}
              max={1}
              busy={picker.busy}
              label="选择图片或视频"
              drop
            />
            {picker.error !== null ? <p className="text-[13px] text-destructive">{picker.error}</p> : null}
          </Field>
        }
      >
        <Field label="放大倍数">
          <Segmented value={scale} options={[{ value: 2, label: '2 倍' }, { value: 4, label: '4 倍' }]} onChange={setScale} disabled={busy} />
        </Field>
      </Composer>
    </StudioPage>
  )
}

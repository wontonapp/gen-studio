import { useState } from 'react'

import { Composer } from '@/components/composer'
import { ActiveJobs, RecentJobs, useSeed } from '@/components/feed'
import { Field, Segmented } from '@/components/controls'
import { Uploader, usePicked } from '@/components/uploader'
import { api, humanError } from '@/lib/api'
import { useJobs, useModel } from '@/lib/jobs'
import { KIND_META } from '@/lib/meta'

const RATIOS = [
  { value: '1:1', label: '方形' },
  { value: '4:3', label: '横' },
  { value: '16:9', label: '宽' },
  { value: '9:16', label: '竖' }
] as const

const SIZES: Record<string, string> = {
  '1:1': '1024x1024',
  '4:3': '1152x864',
  '16:9': '1280x720',
  '9:16': '720x1280'
}

export function ImagePage() {
  const { apply } = useJobs()
  const model = useModel('image')
  const [prompt, setPrompt] = useState('')
  const [ratio, setRatio] = useState<string>('1:1')
  const [seed, setSeed] = useState('')
  const [steps, setSteps] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const picker = usePicked(16, 'image/png,image/jpeg,image/webp')

  useSeed('image', (params, assets) => {
    setPrompt(typeof params.prompt === 'string' ? params.prompt : '')
    const size = typeof params.size === 'string' ? params.size : '1024x1024'
    setRatio(Object.entries(SIZES).find(([, value]) => value === size)?.[0] ?? '1:1')
    setSeed(typeof params.seed === 'number' ? String(params.seed) : '')
    setSteps(typeof params.steps === 'number' ? String(params.steps) : '')
    picker.restore(assets)
  })

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const body = {
        prompt,
        size: SIZES[ratio] ?? '1024x1024',
        ...(seed === '' ? {} : { seed: Number(seed) }),
        ...(steps === '' ? {} : { steps: Number(steps) })
      }
      const job = picker.items.length > 0 ? await api.edit(body, picker.items.map((item) => item.asset)) : await api.image(body)
      apply(job)
      picker.clear()
      setPrompt('')
    } catch (cause) {
      setError(humanError(cause).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold tracking-tight">{KIND_META.image.title}</h1>
      <Composer
        prompt={prompt}
        onPrompt={setPrompt}
        placeholder="想要什么画面？比如：雨后街角的橘猫，胶片质感"
        examples={['橘猫在看雨', '雪山下的木屋', '赛博朋克夜市']}
        onSubmit={() => void submit()}
        busy={busy}
        disabled={!model.available || picker.busy}
        error={error}
        advanced={
          <>
            <Field label="种子">
              <input className="field" inputMode="numeric" placeholder="随机" value={seed} onChange={(event) => setSeed(event.target.value.replace(/\D/g, ''))} />
            </Field>
            <Field label="步数">
              <input className="field" inputMode="numeric" placeholder="6" value={steps} onChange={(event) => setSteps(event.target.value.replace(/\D/g, ''))} />
            </Field>
          </>
        }
      >
        <Field label="参考图" hint={`最多 16 张，可不传`}>
          <Uploader items={picker.items} onAdd={(files) => void picker.add(files)} onRemove={picker.remove} accept={picker.accept} max={16} busy={picker.busy} label="加图" />
          {picker.error !== null ? <p className="text-[13px] text-destructive">{picker.error}</p> : null}
        </Field>
        <Field label="画面比例">
          <Segmented value={ratio} options={[...RATIOS]} onChange={setRatio} disabled={busy} />
        </Field>
      </Composer>
      {!model.available ? <p className="-mt-2 text-[13px] text-muted-foreground">图片模型还没上线，等 GPU 机接上就能用。</p> : null}
      <ActiveJobs kind="image" />
      <RecentJobs kind="image" />
    </div>
  )
}

import { useState } from 'react'

import { Composer } from '@/components/composer'
import { Field } from '@/components/controls'
import { StudioPage, useSeed } from '@/components/feed'
import { Uploader, usePicked } from '@/components/uploader'
import { api, humanError } from '@/lib/api'
import { useJobs, useModel } from '@/lib/jobs'
import { cn } from '@/lib/utils'

const RATIOS = [
  { value: '1:1', ratio: [18, 18], size: '1024x1024' },
  { value: '4:3', ratio: [20, 15], size: '1152x864' },
  { value: '16:9', ratio: [22, 12], size: '1280x720' },
  { value: '9:16', ratio: [13, 21], size: '720x1280' }
] as const

function Shape({ width, height }: { width: number; height: number }) {
  return (
    <svg viewBox="0 0 26 26" width="26" height="26" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6">
      <rect x={(26 - width) / 2} y={(26 - height) / 2} width={width} height={height} rx="2" />
    </svg>
  )
}

export function ImagePage() {
  const { apply, models, loading } = useJobs()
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
    setRatio(RATIOS.find((entry) => entry.size === size)?.value ?? '1:1')
    setSeed(typeof params.seed === 'number' ? String(params.seed) : '')
    setSteps(typeof params.steps === 'number' ? String(params.steps) : '')
    picker.restore(assets)
  })

  const submit = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const body = {
        prompt,
        size: RATIOS.find((entry) => entry.value === ratio)?.size ?? '1024x1024',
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
    <StudioPage kind="image">
      <Composer
        prompt={prompt}
        onPrompt={setPrompt}
        placeholder="想要什么画面？比如：雨后街角的橘猫，胶片质感"
        examples={['橘猫在看雨', '雪山下的木屋', '赛博朋克夜市']}
        onSubmit={() => void submit()}
        busy={busy}
        disabled={!model.available || picker.busy}
        error={error}
        status={loading || models === null ? '正在连接…' : !model.dispatchOk ? '调度器暂时不可用' : !model.available ? '模型没上线' : '正在上传…'}
        onRetry={() => void submit()}
        submitLabel="生成图片"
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
        <Field label="参考图" hint="可选">
          <Uploader items={picker.items} onAdd={(files) => void picker.add(files)} onRemove={picker.remove} accept={picker.accept} max={16} busy={picker.busy} label="加图" />
          {picker.error !== null ? <p className="text-[13px] text-destructive">{picker.error}</p> : null}
        </Field>
        <Field label="画面比例">
          <div className="flex gap-1.5">
            {RATIOS.map((entry) => (
              <button
                key={entry.value}
                type="button"
                disabled={busy}
                onClick={() => setRatio(entry.value)}
                className={cn(
                  'flex h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl border border-border text-[11px] text-muted-foreground transition-colors',
                  ratio === entry.value ? 'border-primary bg-secondary text-foreground' : 'hover:bg-accent'
                )}
              >
                <Shape width={entry.ratio[0]} height={entry.ratio[1]} />
                {entry.value}
              </button>
            ))}
          </div>
        </Field>
      </Composer>
    </StudioPage>
  )
}

import { useState } from 'react'

import { Composer } from '@/components/composer'
import { ActiveJobs, RecentJobs, useSeed } from '@/components/feed'
import { Field, Segmented, Switch } from '@/components/controls'
import { Uploader, usePicked } from '@/components/uploader'
import { api, humanError } from '@/lib/api'
import { useJobs, useModel } from '@/lib/jobs'
import { KIND_META } from '@/lib/meta'

const LYRICS_EXAMPLE = '[Verse]\n窗外的雨落在旧屋檐\n[Chorus]\n再等一等 天就会亮'

export function MusicPage() {
  const { apply } = useJobs()
  const model = useModel('music')
  const [prompt, setPrompt] = useState('')
  const [lyrics, setLyrics] = useState('')
  const [instrumental, setInstrumental] = useState(false)
  const [duration, setDuration] = useState(60)
  const [format, setFormat] = useState<'mp3' | 'wav'>('mp3')
  const [seed, setSeed] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const reference = usePicked(1, 'audio/mpeg,audio/wav,audio/mp4,audio/ogg,audio/flac')

  useSeed('music', (params, assets) => {
    setPrompt(typeof params.prompt === 'string' ? params.prompt : '')
    setLyrics(typeof params.lyrics === 'string' ? params.lyrics : '')
    setInstrumental(params.instrumental === true)
    setDuration(typeof params.duration_sec === 'number' ? params.duration_sec : 60)
    setFormat(params.output_format === 'wav' ? 'wav' : 'mp3')
    setSeed(typeof params.seed === 'number' ? String(params.seed) : '')
    reference.restore(assets)
  })

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const referenceAsset = reference.items[0]
      const job = await api.music({
        prompt,
        duration_sec: duration,
        instrumental,
        output_format: format,
        ...(lyrics.trim() === '' ? {} : { lyrics }),
        ...(referenceAsset === undefined ? {} : { reference_audio_asset_id: referenceAsset.asset.assetId }),
        ...(seed === '' ? {} : { seed: Number(seed) })
      })
      apply(job)
      setLyrics('')
      pickerClear()
      setPrompt('')
    } catch (cause) {
      setError(humanError(cause).message)
    } finally {
      setBusy(false)
    }
  }

  const pickerClear = (): void => reference.clear()

  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold tracking-tight">{KIND_META.music.title}</h1>
      <Composer
        prompt={prompt}
        onPrompt={setPrompt}
        placeholder="描述风格和情绪。比如：温暖的民谣吉他，女声轻唱，BPM 92"
        examples={['温暖的民谣吉他，女声轻唱', '夜里的 lo-fi 钢琴', '轻快的夏日放克']}
        onSubmit={() => void submit()}
        busy={busy}
        disabled={!model.available || reference.busy}
        error={error}
        advanced={
          <Field label="种子">
            <input className="field" inputMode="numeric" placeholder="随机" value={seed} onChange={(event) => setSeed(event.target.value.replace(/\D/g, ''))} />
          </Field>
        }
      >
        <Switch checked={instrumental} onChange={setInstrumental} label="纯音乐，不要人声" disabled={busy} />
        {!instrumental ? (
          <Field label="歌词" hint="可选，段落用 [Verse] [Chorus] 标记">
            <textarea
              className="field-area min-h-32 font-mono text-[14px]"
              value={lyrics}
              maxLength={8000}
              onChange={(event) => setLyrics(event.target.value)}
              placeholder={LYRICS_EXAMPLE}
            />
          </Field>
        ) : null}
        <div className="grid grid-cols-2 gap-3">
          <Field label="时长">
            <select className="field" value={duration} onChange={(event) => setDuration(Number(event.target.value))} disabled={busy}>
              <option value={30}>30 秒</option>
              <option value={60}>1 分钟</option>
              <option value={120}>2 分钟</option>
              <option value={300}>5 分钟</option>
            </select>
          </Field>
          <Field label="格式">
            <Segmented value={format} options={[{ value: 'mp3', label: 'MP3' }, { value: 'wav', label: 'WAV' }]} onChange={setFormat} disabled={busy} />
          </Field>
        </div>
        <Field label="参考音频" hint="可选，给风格或人声">
          <Uploader items={reference.items} onAdd={(files) => void reference.add(files)} onRemove={reference.remove} accept={reference.accept} max={1} busy={reference.busy} label="音频" />
          {reference.error !== null ? <p className="text-[13px] text-destructive">{reference.error}</p> : null}
        </Field>
      </Composer>
      {!model.available ? <p className="-mt-2 text-[13px] text-muted-foreground">音乐模型还没上线。</p> : null}
      <ActiveJobs kind="music" />
      <RecentJobs kind="music" />
    </div>
  )
}

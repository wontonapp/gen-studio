import { useState } from 'react'

import { Composer } from '@/components/composer'
import { Field, Segmented, Switch } from '@/components/controls'
import { StudioPage, useSeed } from '@/components/feed'
import { Uploader, usePicked } from '@/components/uploader'
import { Plus } from '@/components/icons'
import { api, humanError } from '@/lib/api'
import { useJobs, useModel } from '@/lib/jobs'

export function MusicPage() {
  const { apply, models, loading } = useJobs()
  const model = useModel('music')
  const [prompt, setPrompt] = useState('')
  const [lyrics, setLyrics] = useState('')
  const [writeLyrics, setWriteLyrics] = useState(false)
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
    setWriteLyrics(typeof params.lyrics === 'string' && params.lyrics !== '')
    setInstrumental(params.instrumental === true)
    setDuration(typeof params.duration_sec === 'number' ? params.duration_sec : 60)
    setFormat(params.output_format === 'wav' ? 'wav' : 'mp3')
    setSeed(typeof params.seed === 'number' ? String(params.seed) : '')
    reference.restore(assets)
  })

  const submit = async (): Promise<void> => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const referenceAsset = reference.items[0]
      apply(
        await api.music({
          prompt,
          duration_sec: duration,
          instrumental,
          output_format: format,
          ...(!instrumental && lyrics.trim() !== '' ? { lyrics } : {}),
          ...(referenceAsset === undefined ? {} : { reference_audio_asset_id: referenceAsset.asset.assetId }),
          ...(seed === '' ? {} : { seed: Number(seed) })
        })
      )
      setLyrics('')
      setWriteLyrics(false)
      reference.clear()
      setPrompt('')
    } catch (cause) {
      setError(humanError(cause).message)
    } finally {
      setBusy(false)
    }
  }

  const insert = (tag: string): void => {
    setLyrics((current) => `${current}${current === '' ? '' : '\n'}${tag}\n`)
  }

  return (
    <StudioPage kind="music">
      <Composer
        prompt={prompt}
        onPrompt={setPrompt}
        placeholder="描述风格和情绪。比如：温暖的民谣吉他，女声轻唱"
        examples={['温暖的民谣吉他，女声轻唱', '夜里的 lo-fi 钢琴', '轻快的夏日放克']}
        onSubmit={() => void submit()}
        busy={busy}
        disabled={!model.available || reference.busy}
        error={error}
        status={loading || models === null ? '正在连接…' : !model.dispatchOk ? '调度器暂时不可用' : !model.available ? '模型没上线' : '正在上传…'}
        onRetry={() => void submit()}
        submitLabel="生成音乐"
        advanced={
          <>
            <Field label="种子">
              <input className="field" inputMode="numeric" placeholder="随机" value={seed} onChange={(event) => setSeed(event.target.value.replace(/\D/g, ''))} />
            </Field>
            <Field label="下载格式">
              <Segmented value={format} options={[{ value: 'mp3', label: 'MP3' }, { value: 'wav', label: 'WAV' }]} onChange={setFormat} disabled={busy} />
            </Field>
          </>
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <Switch checked={instrumental} onChange={setInstrumental} label="纯音乐，不要人声" disabled={busy} />
          {!instrumental && !writeLyrics ? (
            <button type="button" onClick={() => setWriteLyrics(true)} className="chip ml-auto h-8 shrink-0">
              <Plus size={13} />自己写歌词
            </button>
          ) : null}
        </div>
        {!instrumental ? (
          writeLyrics ? (
            <Field label="歌词">
              <textarea className="field-area min-h-32 text-[14px] leading-6" value={lyrics} maxLength={8000} onChange={(event) => setLyrics(event.target.value)} placeholder="写歌词，或者用下面的按钮插入段落" />
              <div className="flex gap-1.5 pt-1">
                <button type="button" onClick={() => insert('[Verse]')} className="chip">+ 主歌</button>
                <button type="button" onClick={() => insert('[Chorus]')} className="chip">+ 副歌</button>
                {lyrics !== '' ? (
                  <button type="button" onClick={() => { setLyrics(''); setWriteLyrics(false) }} className="chip ml-auto">收起</button>
                ) : null}
              </div>
            </Field>
          ) : null
        ) : null}
        <Field label="时长">
          <select className="field" value={duration} onChange={(event) => setDuration(Number(event.target.value))} disabled={busy}>
            <option value={30}>30 秒</option>
            <option value={60}>1 分钟</option>
            <option value={120}>2 分钟</option>
            <option value={300}>5 分钟</option>
          </select>
        </Field>
        <Field label="参考音频" hint="可选">
          <Uploader items={reference.items} onAdd={(files) => void reference.add(files)} onRemove={reference.remove} accept={reference.accept} max={1} busy={reference.busy} label="加音频" icon="audio" />
          {reference.error !== null ? <p className="text-[13px] text-destructive">{reference.error}</p> : null}
        </Field>
      </Composer>
    </StudioPage>
  )
}

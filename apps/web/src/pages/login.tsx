import { useEffect, useState } from 'react'

import { Sparkles } from '@/components/icons'
import { ThemeMenu } from '@/components/theme-menu'
import { api, getToken, humanError, onUnauthorized, setToken } from '@/lib/api'
import { useJobs } from '@/lib/jobs'
import type { ConfigView } from '@/lib/types'

export function LoginPage({ onDone }: { onDone: () => void }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="relative grid min-h-dvh place-items-center px-6">
      <ThemeMenu className="fixed top-3 right-3" />
      <form
        className="w-full max-w-sm"
        onSubmit={(event) => {
          event.preventDefault()
          if (value.trim() === '') return
          setToken(value.trim())
          setBusy(true)
          setError(null)
          api
            .models()
            .then(onDone)
            .catch((cause) => {
              setToken(null)
              setError(humanError(cause).status === 401 ? '口令不对，再试一次。' : humanError(cause).message)
            })
            .finally(() => setBusy(false))
        }}
      >
        <div className="flex items-center gap-2.5">
          <span className="grid size-11 place-items-center rounded-md bg-primary text-primary-foreground shadow-sm" data-kubai-trigger>
            <Sparkles size={22} />
          </span>
          <div>
            <h1 className="text-xl font-semibold tracking-tight">工坊</h1>
            <p className="text-[13px] text-muted-foreground">把一句话变成图片、视频和音乐</p>
          </div>
        </div>

        <div className="mt-7 space-y-2">
          <label htmlFor="pass" className="text-[13px] font-medium">
            访问口令
          </label>
          <input
            id="pass"
            type="password"
            className="h-12 w-full rounded-xl border-0 bg-muted px-4 text-[16px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="粘贴或输入口令"
            autoFocus
            autoComplete="off"
          />
          {error !== null ? <p className="text-[13px] text-destructive">{error}</p> : null}
        </div>

        <button type="submit" disabled={busy} className="mt-4 h-12 w-full rounded-xl bg-primary text-[15px] font-medium text-primary-foreground shadow-sm disabled:opacity-60">
          {busy ? '正在进入…' : '进入'}
        </button>
        <p className="mt-3 text-center text-xs text-muted-foreground">第一次来？向给你链接的人要口令。</p>
      </form>
    </div>
  )
}

export function useConfig() {
  const [config, setConfig] = useState<ConfigView | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    api
      .config()
      .then(setConfig)
      .catch(() => setFailed(true))
  }, [])
  const reload = async (): Promise<void> => {
    setFailed(false)
    try {
      setConfig(await api.config())
    } catch {
      setFailed(true)
    }
  }
  return { config, failed, reload }
}

export function useTokenGate(config: ConfigView | null): { ready: boolean; login: boolean; done: () => void } {
  const [loggedIn, setLoggedIn] = useState(getToken() !== null)
  useEffect(() => onUnauthorized(() => setLoggedIn(false)), [])
  if (config === null) return { ready: false, login: false, done: () => undefined }
  if (config.authMode === 'none') return { ready: true, login: false, done: () => undefined }
  return { ready: true, login: !loggedIn, done: () => setLoggedIn(true) }
}

/** Surface the feed's error above the page so a dead API is not a blank screen. */
export function ErrorBanner() {
  const { error, refresh } = useJobs()
  if (error === null) return null
  return (
    <div className="mb-3 rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-[13px] text-destructive">
      <div className="flex items-start gap-2">
        <p className="flex-1">{error.message}</p>
        <button type="button" onClick={() => void refresh()} className="shrink-0 underline underline-offset-2">重试</button>
      </div>
      <details className="mt-1 text-xs opacity-80">
        <summary className="cursor-pointer select-none">详情</summary>
        <p className="mt-1">错误码 {error.code}，状态 {error.status}</p>
      </details>
    </div>
  )
}

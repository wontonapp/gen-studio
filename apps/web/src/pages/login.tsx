import { useEffect, useState } from 'react'
import { KeyRound } from 'lucide-react'

import { api, getToken, humanError, setToken } from '@/lib/api'
import type { ConfigView } from '@/lib/types'
import { useJobs } from '@/lib/jobs'

export function LoginPage({ onDone }: { onDone: () => void }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="grid min-h-dvh place-items-center px-6">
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
              setError(humanError(cause).message)
            })
            .finally(() => setBusy(false))
        }}
      >
        <div className="grid size-11 place-items-center rounded-xl bg-primary text-primary-foreground">
          <KeyRound size={20} />
        </div>
        <h1 className="mt-4 text-xl font-semibold">输入访问令牌</h1>
        <p className="mt-1 text-sm text-muted-foreground">管理员给的那串，只需要输一次。</p>
        <input
          className="field mt-4"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="访问令牌"
          autoFocus
          autoComplete="off"
        />
        {error !== null ? <p className="mt-2 text-[13px] text-destructive">{error}</p> : null}
        <button type="submit" disabled={busy} className="mt-3 h-10 w-full rounded-md bg-primary text-sm font-medium text-primary-foreground disabled:opacity-50">
          {busy ? '验证中…' : '进入'}
        </button>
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
  return { config, failed, reload: () => api.config().then(setConfig) }
}

export function useTokenGate(config: ConfigView | null): { ready: boolean; login: boolean; done: () => void } {
  const [loggedIn, setLoggedIn] = useState(getToken() !== null)
  if (config === null) return { ready: false, login: false, done: () => undefined }
  if (config.authMode === 'none') return { ready: true, login: false, done: () => undefined }
  return { ready: true, login: !loggedIn, done: () => setLoggedIn(true) }
}

/** Surface the feed's error above the page so a dead API is not a blank screen. */
export function ErrorBanner() {
  const { error } = useJobs()
  if (error === null) return null
  return <div className="mb-3 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-[13px] text-destructive">{error}</div>
}

import { Link, NavLink, Outlet } from 'react-router'
import { Moon, Sun } from 'lucide-react'

import { useJobs } from '@/lib/jobs'
import { HISTORY_META, KIND_META, type KindMeta } from '@/lib/meta'
import type { JobKind } from '@/lib/types'
import { useTheme } from '@/lib/theme'
import { cn } from '@/lib/utils'
import { StatusDot } from './button'

function ClusterPill() {
  const { models, loading } = useJobs()
  if (loading) return <span className="text-xs text-muted-foreground">连接中…</span>
  if (models === null || !models.dispatchOk) return <StatusDot tone="error">调度器离线</StatusDot>
  const queue = models.models.reduce((sum, model) => sum + model.queueDepth, 0)
  const online = models.models.some((model) => model.available)
  if (!online) return <StatusDot tone="muted">模型离线</StatusDot>
  if (queue > 0) return <StatusDot tone="live">{`排队 ${queue}`}</StatusDot>
  return <StatusDot tone="ok">空闲</StatusDot>
}

function ThemeButton() {
  const { resolved, setTheme } = useTheme()
  return (
    <button
      type="button"
      aria-label={resolved === 'dark' ? '换成亮色' : '换成暗色'}
      onClick={() => setTheme(resolved === 'dark' ? 'light' : 'dark')}
      className="icon-btn"
    >
      {resolved === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
    </button>
  )
}

const KINDS = Object.entries(KIND_META) as [JobKind, KindMeta][]

export function Shell() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-border/70 bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-3 px-4">
          <div className="flex items-center gap-3">
            <Link to="/" className="text-[17px] font-semibold tracking-tight">
              工坊
            </Link>
            <ClusterPill />
          </div>
          <div className="flex items-center gap-1">
            <NavLink
              to={HISTORY_META.path}
              className="hidden h-9 items-center gap-1.5 rounded-md px-3 text-sm text-muted-foreground hover:bg-accent hover:text-foreground sm:inline-flex"
            >
              <HISTORY_META.icon size={16} />
              历史
            </NavLink>
            <ThemeButton />
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-5xl flex-1">
        <nav aria-label="主菜单" className="fixed inset-y-16 left-[max(0px,calc(50%-40rem))] z-20 hidden w-44 flex-col gap-1 px-3 py-4 lg:flex">
          {KINDS.map(([kind, meta]) => (
            <NavLink
              key={kind}
              to={meta.path}
              end={meta.path === '/'}
              className={({ isActive }) =>
                cn(
                  'flex h-10 items-center gap-2.5 rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                  isActive && 'bg-card font-medium text-foreground shadow-sm'
                )
              }
            >
              <meta.icon size={17} />
              {meta.label}
            </NavLink>
          ))}
          <NavLink
            to={HISTORY_META.path}
            className={({ isActive }) =>
              cn(
                'mt-2 flex h-10 items-center gap-2.5 rounded-md px-3 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                isActive && 'bg-card font-medium text-foreground shadow-sm'
              )
            }
          >
            <HISTORY_META.icon size={17} />
            历史
          </NavLink>
        </nav>

        <main className="w-full min-w-0 px-4 pt-4 pb-24 lg:pl-48">
          <Outlet />
        </main>
      </div>

      <nav aria-label="底部菜单" className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        <div className="mx-auto flex h-16 max-w-md items-stretch justify-around px-2">
          {[...KINDS.map(([kind, meta]) => [kind, meta] as const), ['history', HISTORY_META] as const].map(([key, meta]) => (
            <NavLink
              key={key}
              to={meta.path}
              end={meta.path === '/'}
              className={({ isActive }) => cn('flex w-16 flex-col items-center justify-center gap-0.5 text-[11px]', isActive ? 'text-foreground' : 'text-muted-foreground')}
            >
              <meta.icon size={20} />
              {meta.label}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  )
}

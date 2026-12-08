import { Link, NavLink, Outlet } from 'react-router'

import { useJobs } from '@/lib/jobs'
import { HISTORY_META, KIND_META } from '@/lib/meta'
import { cn } from '@/lib/utils'
import { Sparkles } from './icons'
import { ThemeMenu } from './theme-menu'

const KINDS = Object.entries(KIND_META) as [keyof typeof KIND_META, (typeof KIND_META)[keyof typeof KIND_META]][]

export function Shell() {
  const { authMode, logout } = useJobs()
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-30 border-b border-border/60 bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-14 w-full max-w-[84rem] items-center gap-3 px-4">
          <Link to="/" className="flex shrink-0 items-center gap-2" data-kubai-trigger>
            <span className="grid size-7 place-items-center rounded-md bg-primary text-primary-foreground">
              <Sparkles size={16} />
            </span>
            <span className="text-[17px] font-semibold tracking-tight">工坊</span>
          </Link>

          <nav aria-label="创作类型" className="ml-2 hidden items-center gap-0.5 md:flex">
            {KINDS.map(([kind, meta]) => (
              <NavLink
                key={kind}
                to={meta.path}
                end={meta.path === '/'}
                data-kubai-trigger
                className={({ isActive }) =>
                  cn(
                    'flex h-9 items-center gap-1.5 rounded-lg px-3 text-sm text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                    isActive && 'bg-secondary font-medium text-foreground'
                  )
                }
              >
                <meta.icon size={17} color={meta.color} />
                {meta.label}
              </NavLink>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-1">
            <NavLink to={HISTORY_META.path} data-kubai-trigger className="icon-btn hidden md:inline-grid" aria-label="历史">
              <HISTORY_META.icon size={18} color={HISTORY_META.color} />
            </NavLink>
            <ThemeMenu />
            {authMode === 'token' ? (
              <button type="button" onClick={logout} className="icon-btn text-[13px] inline-grid" aria-label="退出登录">
                退出
              </button>
            ) : null}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[84rem] flex-1 px-4 pt-4 pb-24 md:pb-8">
        <Outlet />
      </main>

      <nav aria-label="底部菜单" className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        <div className="mx-auto flex h-16 max-w-md items-stretch justify-around px-2">
          {[...KINDS.map(([kind, meta]) => [kind, meta] as const), ['history', HISTORY_META] as const].map(([key, meta]) => (
            <NavLink
              key={key}
              to={meta.path}
              end={meta.path === '/'}
              data-kubai-trigger
              className={({ isActive }) => cn('flex w-16 flex-col items-center justify-center gap-0.5 text-[11px]', isActive ? 'text-foreground' : 'text-muted-foreground')}
            >
              <meta.icon size={20} color={meta.color} />
              {meta.label}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  )
}

import { Route, Routes } from 'react-router'

import { Shell } from './components/shell'
import { JobsProvider, useJobs } from './lib/jobs'
import { HistoryPage } from './pages/history'
import { ImagePage } from './pages/image'
import { JobPage } from './pages/job'
import { ErrorBanner, LoginPage, useConfig, useTokenGate } from './pages/login'
import { MusicPage } from './pages/music'
import { UpscalePage } from './pages/upscale'
import { VideoPage } from './pages/video'

export function App() {
  const { config, failed, reload } = useConfig()
  const gate = useTokenGate(config)

  if (failed) {
    return (
      <div className="grid min-h-dvh place-items-center px-6 text-center">
        <div>
          <p className="text-sm text-muted-foreground">连不上服务器。</p>
          <button type="button" onClick={() => void reload()} className="mt-3 h-9 rounded-md border border-border px-4 text-sm">
            再试一次
          </button>
        </div>
      </div>
    )
  }
  if (!gate.ready) return <div className="grid min-h-dvh place-items-center text-sm text-muted-foreground">正在连接…</div>
  if (gate.login) return <LoginPage onDone={gate.done} />

  return (
    <JobsProvider key="jobs" authMode={config?.authMode ?? 'token'}>
      <AppRoutes />
    </JobsProvider>
  )
}

function AppRoutes() {
  const { jobs } = useJobs()
  void jobs
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route
          index
          element={
            <>
              <ErrorBanner />
              <ImagePage />
            </>
          }
        />
        <Route
          path="video"
          element={
            <>
              <ErrorBanner />
              <VideoPage />
            </>
          }
        />
        <Route
          path="music"
          element={
            <>
              <ErrorBanner />
              <MusicPage />
            </>
          }
        />
        <Route
          path="upscale"
          element={
            <>
              <ErrorBanner />
              <UpscalePage />
            </>
          }
        />
        <Route
          path="history"
          element={
            <>
              <ErrorBanner />
              <HistoryPage />
            </>
          }
        />
        <Route path="job/:id" element={<JobPage />} />
        <Route path="*" element={<p className="py-10 text-center text-sm text-muted-foreground">页面不存在。</p>} />
      </Route>
    </Routes>
  )
}

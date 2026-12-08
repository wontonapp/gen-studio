import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '../../../..')
const VENDOR = path.join(ROOT, 'vendor/vram-dispatch')
const CONTROL = path.join(VENDOR, 'control-plane/dist/index.js')
const WORKER = path.join(VENDOR, 'fake-worker/fake_worker.py')
const LOCAL_PYTHON = path.join(ROOT, '.cache/py/bin/python')
const PYTHON = process.env.PYTHON ?? (existsSync(LOCAL_PYTHON) ? LOCAL_PYTHON : 'python3')

export const API_TOKEN = 'dispatch-api-token-123456'
export const WORKER_TOKEN = 'dispatch-worker-token-123456'
export const WEBHOOK_SECRET = 'webhook-secret-for-tests-1234'

const MODELS = JSON.stringify(
  ['minimax-h3-image', 'minimax-h3-fl2va', 'minimax-h3-ref2va', 'minimax-music3', 'seedvr2'].map((modelKey) => ({
    modelKey,
    needMib: 1000,
    policy: 'ephemeral'
  }))
)

export interface DispatchStack {
  url: string
  close: () => Promise<void>
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      server.close(() => resolve(port))
    })
  })
}

async function waitFor(url: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_000) })
      if (response.ok) return
    } catch {
      // The process is still starting.
    }
    if (Date.now() > deadline) throw new Error(`等 ${url} 就绪超时`)
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

function stop(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve()
  child.kill('SIGTERM')
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      resolve()
    }, 3_000)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
  })
}

export async function startDispatch(options: { worker?: boolean; failMode?: string; jobSec?: number } = {}): Promise<DispatchStack> {
  const dir = await mkdtemp(path.join(tmpdir(), 'gen-dispatch-test-'))
  const port = await freePort()
  const adminPort = await freePort()
  const children: ChildProcess[] = []
  const base = `http://127.0.0.1:${port}`
  const control = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', CONTROL], {
    cwd: path.join(VENDOR, 'control-plane'),
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      API_TOKEN,
      WORKER_TOKEN,
      WEBHOOK_SECRET,
      DB_PATH: path.join(dir, 'dispatch.db'),
      ARTIFACTS_DIR: path.join(dir, 'artifacts'),
      SCHEDULER_TICK_MS: '50',
      HEARTBEAT_SEC: '1',
      LEASE_SEC: '1',
      POLL_HOLD_SEC: '1',
      WORKER_LOST_SEC: '5',
      WORKER_STALE_SEC: '5',
      MAX_QUEUED_PER_USER: '50',
      LOG_LEVEL: 'silent'
    },
    stdio: process.env.DEBUG_DISPATCH === undefined ? 'ignore' : 'inherit'
  })
  children.push(control)
  try {
    await waitFor(`${base}/healthz`)
    if (options.worker !== false) {
      const worker = spawn(PYTHON, [WORKER], {
        env: {
          ...process.env,
          CONTROL_PLANE_URL: base,
          WORKER_TOKEN,
          FAKE_NAME: 'test-worker',
          FAKE_JOB_SEC: String(options.jobSec ?? 0.4),
          FAKE_FAIL_MODE: options.failMode ?? 'none',
          FAKE_ADMIN_PORT: String(adminPort),
          FAKE_MODELS: MODELS,
          FAKE_LOG_LEVEL: 'WARNING'
        },
        stdio: process.env.DEBUG_DISPATCH === undefined ? 'ignore' : 'inherit'
      })
      children.push(worker)
      await waitFor(`${base}/v1/cluster/status`, 20_000)
      const deadline = Date.now() + 20_000
      for (;;) {
        const response = await fetch(`${base}/v1/cluster/status`)
        const body = (await response.json()) as { workers?: { state?: string }[] }
        if ((body.workers ?? []).some((entry) => entry.state !== 'offline')) break
        if (Date.now() > deadline) throw new Error('假 worker 没上线')
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
    }
  } catch (error) {
    await Promise.all(children.map(stop))
    await rm(dir, { recursive: true, force: true })
    throw error
  }
  return {
    url: base,
    close: async () => {
      await Promise.all(children.reverse().map(stop))
      await rm(dir, { recursive: true, force: true })
    }
  }
}

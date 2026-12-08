import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export type JobKind = 'image' | 'video' | 'music' | 'upscale'
export type JobStatus = 'queued' | 'assigned' | 'loading_model' | 'running' | 'uploading' | 'cancelling' | 'succeeded' | 'failed' | 'cancelled'

export interface AssetRow {
  id: string
  user_id: string
  path: string
  name: string
  mime: string
  bytes: number
  sha256: string
  width: number | null
  height: number | null
  duration_sec: number | null
  poster_id: string | null
  created_at: number
}

export interface JobRow {
  id: string
  user_id: string
  kind: JobKind
  model: string
  status: JobStatus
  progress: number
  queue_position: number | null
  eta_sec: number | null
  stage: string | null
  params: string
  priority: string
  dispatch_id: string | null
  error_code: string | null
  error_message: string | null
  created_at: number
  started_at: number | null
  finished_at: number | null
  cancel_requested: number
}

const DDL = `
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  path TEXT NOT NULL,
  name TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  duration_sec REAL,
  poster_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS assets_user ON assets(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS assets_created ON assets(created_at);

CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  model TEXT NOT NULL,
  status TEXT NOT NULL,
  progress REAL NOT NULL DEFAULT 0,
  queue_position INTEGER,
  eta_sec INTEGER,
  stage TEXT,
  params TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'normal',
  dispatch_id TEXT,
  error_code TEXT,
  error_message TEXT,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  finished_at INTEGER,
  cancel_requested INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS jobs_user ON jobs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS jobs_active ON jobs(status, created_at);

CREATE TABLE IF NOT EXISTS job_inputs (
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL,
  role TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  PRIMARY KEY (job_id, role, ordinal)
);

CREATE TABLE IF NOT EXISTS job_outputs (
  job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL,
  PRIMARY KEY (job_id, ordinal)
);
`

export class Db {
  readonly raw: DatabaseSync

  constructor(file: string) {
    mkdirSync(path.dirname(file), { recursive: true })
    this.raw = new DatabaseSync(file)
    this.raw.exec('PRAGMA journal_mode = WAL')
    this.raw.exec('PRAGMA busy_timeout = 5000')
    this.raw.exec('PRAGMA foreign_keys = ON')
    this.raw.exec(DDL)
  }

  close(): void {
    this.raw.close()
  }

  insertAsset(asset: AssetRow): void {
    this.raw
      .prepare(
        `INSERT INTO assets (id, user_id, path, name, mime, bytes, sha256, width, height, duration_sec, poster_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        asset.id,
        asset.user_id,
        asset.path,
        asset.name,
        asset.mime,
        asset.bytes,
        asset.sha256,
        asset.width,
        asset.height,
        asset.duration_sec,
        asset.poster_id,
        asset.created_at
      )
  }

  asset(id: string): AssetRow | undefined {
    return this.raw.prepare('SELECT * FROM assets WHERE id = ?').get(id) as AssetRow | undefined
  }

  insertJob(job: {
    id: string
    userId: string
    kind: JobKind
    model: string
    params: string
    priority: string
    createdAt: number
  }): void {
    this.raw
      .prepare(
        `INSERT INTO jobs (id, user_id, kind, model, status, progress, params, priority, created_at)
         VALUES (?, ?, ?, ?, 'queued', 0, ?, ?, ?)`
      )
      .run(job.id, job.userId, job.kind, job.model, job.params, job.priority, job.createdAt)
  }

  job(id: string): JobRow | undefined {
    return this.raw.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as JobRow | undefined
  }

  updateJob(id: string, fields: Partial<Pick<JobRow, 'status' | 'progress' | 'queue_position' | 'eta_sec' | 'stage' | 'dispatch_id' | 'error_code' | 'error_message' | 'started_at' | 'finished_at' | 'cancel_requested'>>): void {
    const entries = Object.entries(fields).filter(([, value]) => value !== undefined)
    if (entries.length === 0) return
    const set = entries.map(([key]) => `${key} = ?`).join(', ')
    this.raw.prepare(`UPDATE jobs SET ${set} WHERE id = ?`).run(...entries.map(([, value]) => value as string | number | null), id)
  }

  /** Update only while the job is not terminal, so a late snapshot cannot roll it back. */
  updateActive(id: string, fields: Partial<Pick<JobRow, 'status' | 'progress' | 'queue_position' | 'eta_sec' | 'stage' | 'started_at' | 'finished_at' | 'error_code' | 'error_message' | 'cancel_requested'>>): void {
    const entries = Object.entries(fields).filter(([, value]) => value !== undefined)
    if (entries.length === 0) return
    const set = entries.map(([key]) => `${key} = ?`).join(', ')
    this.raw
      .prepare(`UPDATE jobs SET ${set} WHERE id = ? AND status NOT IN ('succeeded', 'failed', 'cancelled')`)
      .run(...entries.map(([, value]) => value as string | number | null), id)
  }

  addInput(jobId: string, assetId: string, role: string, ordinal: number): void {
    this.raw.prepare('INSERT INTO job_inputs (job_id, asset_id, role, ordinal) VALUES (?, ?, ?, ?)').run(jobId, assetId, role, ordinal)
  }

  inputs(jobId: string): { asset_id: string; role: string }[] {
    return this.raw.prepare('SELECT asset_id, role FROM job_inputs WHERE job_id = ? ORDER BY ordinal').all(jobId) as unknown as { asset_id: string; role: string }[]
  }

  addOutput(jobId: string, assetId: string, ordinal: number): void {
    this.raw.prepare('INSERT INTO job_outputs (job_id, asset_id, ordinal) VALUES (?, ?, ?)').run(jobId, assetId, ordinal)
  }

  outputAssets(jobId: string): AssetRow[] {
    return this.raw
      .prepare('SELECT a.* FROM job_outputs o JOIN assets a ON a.id = o.asset_id WHERE o.job_id = ? ORDER BY o.ordinal')
      .all(jobId) as unknown as AssetRow[]
  }

  deleteJob(id: string): void {
    this.raw.prepare('DELETE FROM job_outputs WHERE job_id = ?').run(id)
    this.raw.prepare('DELETE FROM job_inputs WHERE job_id = ?').run(id)
    this.raw.prepare('DELETE FROM jobs WHERE id = ?').run(id)
  }

  deleteAsset(id: string): void {
    this.raw.prepare("UPDATE assets SET poster_id = NULL WHERE poster_id = ?").run(id)
    this.raw.prepare('DELETE FROM assets WHERE id = ?').run(id)
  }

  listJobs(options: { userId: string; kind?: JobKind; status?: JobStatus; q?: string; before?: number; cursorId?: string; limit: number }): JobRow[] {
    const where = ['user_id = ?']
    const args: (string | number)[] = [options.userId]
    if (options.kind !== undefined) {
      where.push('kind = ?')
      args.push(options.kind)
    }
    if (options.status !== undefined) {
      where.push('status = ?')
      args.push(options.status)
    }
    if (options.q !== undefined && options.q !== '') {
      where.push("params LIKE ? ESCAPE '\\'")
      args.push(`%${options.q.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`)
    }
    if (options.before !== undefined) where.push('(created_at < ? OR (created_at = ? AND id < ?))')
    if (options.before !== undefined) args.push(options.before, options.before, options.cursorId ?? '')
    args.push(options.limit)
    return this.raw
      .prepare(`SELECT * FROM jobs WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`)
      .all(...args) as unknown as JobRow[]
  }

  activeJobs(): JobRow[] {
    return this.raw
      .prepare("SELECT * FROM jobs WHERE status NOT IN ('succeeded', 'failed', 'cancelled') ORDER BY created_at")
      .all() as unknown as JobRow[]
  }

  /** Finished jobs older than the cutoff. */
  expiredJobs(cutoff: number): JobRow[] {
    return this.raw
      .prepare("SELECT * FROM jobs WHERE finished_at IS NOT NULL AND finished_at < ?")
      .all(cutoff) as unknown as JobRow[]
  }

  /** Assets no job references (uploads are kept only while a job uses them). */
  unreferencedAssets(cutoff: number): AssetRow[] {
    return this.raw
      .prepare(
        `SELECT * FROM assets a WHERE a.created_at < ?
           AND NOT EXISTS (SELECT 1 FROM job_inputs i WHERE i.asset_id = a.id)
           AND NOT EXISTS (SELECT 1 FROM job_outputs o WHERE o.asset_id = a.id)
           AND NOT EXISTS (SELECT 1 FROM assets p WHERE p.poster_id = a.id)
         LIMIT 500`
      )
      .all(cutoff) as unknown as AssetRow[]
  }

  /** Job count per user for the queue cap. */
  activeCount(userId: string): number {
    const row = this.raw
      .prepare("SELECT COUNT(*) AS n FROM jobs WHERE user_id = ? AND status NOT IN ('succeeded', 'failed', 'cancelled')")
      .get(userId) as { n: number }
    return row.n
  }

  /** True when a live job input/output or video poster still points at this asset. */
  assetReferenced(assetId: string, ignoreJob?: string): boolean {
    const row = this.raw
      .prepare(
        `SELECT 1 FROM job_inputs i WHERE i.asset_id = ? AND i.job_id != ?
         UNION ALL SELECT 1 FROM job_outputs o WHERE o.asset_id = ? AND o.job_id != ?
         UNION ALL SELECT 1 FROM assets a WHERE a.poster_id = ?
         LIMIT 1`
      )
      .get(assetId, ignoreJob ?? '', assetId, ignoreJob ?? '', assetId)
    return row !== undefined
  }

  transaction<T>(fn: () => T): T {
    this.raw.exec('BEGIN')
    try {
      const result = fn()
      this.raw.exec('COMMIT')
      return result
    } catch (error) {
      this.raw.exec('ROLLBACK')
      throw error
    }
  }
}

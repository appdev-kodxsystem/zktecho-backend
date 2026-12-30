import { createHash, randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import { config } from '../config.js'
import { pool, transaction } from '../db.js'
import { badRequest, HttpError } from '../lib/errors.js'
import { addDays, splitLocal, wallClock } from '../lib/time.js'
import { derivePunches, type Scan } from './punchBuilder.js'
import { getSettings } from './settings.js'
import type { Schedule, Settings } from '../types.js'

/** One scan: who and when, as the restaurant's wall clock "YYYY-MM-DD HH:MM:SS". */
export interface RawLog {
  userId: string
  at: string
}

export interface DeviceClient {
  fetchLogs(ip: string, port: number): Promise<RawLog[]>
  /** Connects and disconnects. Throws if the machine cannot be reached. */
  ping(ip: string, port: number): Promise<{ users: number | null; logs: number | null }>
}

const require = createRequire(import.meta.url)

/** Talks to a real ZKTeco machine over its network port. */
export const zkClient: DeviceClient = {
  async fetchLogs(ip, port) {
    const ZKLib = require('node-zklib')
    const zk = new ZKLib(ip, port, 15000, 4000)
    try {
      await zk.createSocket()
      const { data } = await zk.getAttendances()
      return (data as { deviceUserId: string | number; recordTime: Date }[])
        .filter((r) => r.deviceUserId !== undefined && r.deviceUserId !== '' && r.recordTime instanceof Date && !Number.isNaN(r.recordTime.getTime()))
        .map((r) => ({ userId: String(r.deviceUserId), at: wallClock(r.recordTime) }))
    } catch (e) {
      throw new HttpError(502, `Could not read the machine at ${ip}:${port}. ${describe(e)}`)
    } finally {
      await zk.disconnect().catch(() => {})
    }
  },
  async ping(ip, port) {
    const ZKLib = require('node-zklib')
    const zk = new ZKLib(ip, port, 8000, 4000)
    try {
      await zk.createSocket()
      const info = await zk.getInfo().catch(() => null)
      return { users: info?.userCounts ?? null, logs: info?.logCounts ?? null }
    } catch (e) {
      throw new HttpError(502, `Could not reach the machine at ${ip}:${port}. ${describe(e)}`)
    } finally {
      await zk.disconnect().catch(() => {})
    }
  },
}

function describe(e: unknown) {
  const text = e instanceof Error ? e.message : typeof e === 'object' && e && 'err' in e ? String((e as { err: unknown }).err) : String(e)
  return text.replace(/\s+/g, ' ').slice(0, 200)
}

let client: DeviceClient = zkClient
/** For tests. */
export const useDeviceClient = (c: DeviceClient) => {
  client = c
}

const USER_ID = /^[A-Za-z0-9_-]{1,24}$/
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/

export function parseLogs(input: unknown): RawLog[] {
  if (!Array.isArray(input)) throw badRequest('Send a list of scans.')
  if (input.length > 50_000) throw badRequest('Send at most 50,000 scans at a time.')
  return input.map((l, i) => {
    const userId = String(l?.userId ?? '').trim()
    const at = String(l?.at ?? '').trim()
    if (!USER_ID.test(userId)) throw badRequest(`Scan ${i + 1}: bad user ID.`)
    if (!TIMESTAMP.test(at)) throw badRequest(`Scan ${i + 1}: time must look like 2026-05-04 09:03:00.`)
    const { date } = splitLocal(at)
    if (Number.isNaN(new Date(`${date}T12:00:00`).getTime())) throw badRequest(`Scan ${i + 1}: bad date.`)
    return { userId, at: at.replace('T', ' ').slice(0, 19).padEnd(19, ':00').slice(0, 19) }
  })
}

export interface IngestResult {
  fetched: number
  inserted: number
  newPeople: number
  daysUpdated: number
}

/** Rebuilds the working day of one person, for every day from `from` to `to`, out of all their scans. */
async function rebuild(db: Parameters<Parameters<typeof transaction>[0]>[0], orgId: number, userId: string, from: string, to: string, settings: Settings) {
  const { rows: sched } = await db.query<{ from_date: string; shift: Schedule['shift'] }>(
    'SELECT from_date, shift FROM schedules WHERE org_id = $1 AND employee_id = $2 ORDER BY from_date',
    [orgId, userId],
  )
  const shiftOn = (date: string) => (sched.findLast((s) => s.from_date <= date) ?? sched[0])?.shift
  const overnightEnd = (date: string) => {
    const id = shiftOn(date)
    const shift = id && settings.shifts[id]
    return shift && shift.end <= shift.start ? shift.end + 1440 : null
  }
  // Load a day more on each side: an overnight check-out lands the morning after.
  const { rows } = await db.query<{ scanned_at: string }>(
    `SELECT scanned_at FROM device_logs WHERE org_id = $1 AND device_user_id = $2 AND scanned_at >= $3 AND scanned_at < $4 ORDER BY scanned_at`,
    [orgId, userId, `${addDays(from, -1)} 00:00:00`, `${addDays(to, 2)} 00:00:00`],
  )
  const scans: Scan[] = rows.map((r) => splitLocal(r.scanned_at))
  const days = derivePunches(scans, overnightEnd).filter((d) => d.date >= from && d.date <= to)
  // Punches only ever come from scans, so a day that no longer has any is dropped.
  await db.query('DELETE FROM punches WHERE org_id = $1 AND employee_id = $2 AND date BETWEEN $3 AND $4 AND date <> ALL($5::date[])', [
    orgId, userId, from, to, days.map((d) => d.date),
  ])
  for (const d of days)
    await db.query(
      `INSERT INTO punches (org_id, employee_id, date, in_minutes, out_minutes) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (org_id, employee_id, date) DO UPDATE SET in_minutes = EXCLUDED.in_minutes, out_minutes = EXCLUDED.out_minutes`,
      [orgId, userId, d.date, d.in, d.out],
    )
  return days.length
}

/** Stores new scans, adds anyone not seen before as "waiting for details", and rebuilds the affected days. */
export async function ingestLogs(orgId: number, logs: RawLog[]): Promise<IngestResult> {
  const settings = await getSettings(orgId)
  return transaction(async (db) => {
    // Several syncs of one business at once would rebuild the same days twice; take turns.
    await db.query('SELECT pg_advisory_xact_lock(727004, $1::int)', [orgId])
    let inserted: { device_user_id: string; scanned_at: string }[] = []
    for (let i = 0; i < logs.length; i += 5000) {
      const chunk = logs.slice(i, i + 5000)
      const res = await db.query<{ device_user_id: string; scanned_at: string }>(
        `INSERT INTO device_logs (org_id, device_user_id, scanned_at)
         SELECT $1, u.id, u.at FROM unnest($2::text[], $3::timestamp[]) AS u(id, at) ON CONFLICT DO NOTHING
         RETURNING device_user_id, scanned_at`,
        [orgId, chunk.map((l) => l.userId), chunk.map((l) => l.at)],
      )
      inserted = inserted.concat(res.rows)
    }

    const range = new Map<string, { from: string; to: string }>()
    for (const r of inserted) {
      const { date } = splitLocal(r.scanned_at)
      const cur = range.get(r.device_user_id)
      if (!cur) range.set(r.device_user_id, { from: date, to: date })
      else {
        if (date < cur.from) cur.from = date
        if (date > cur.to) cur.to = date
      }
    }

    let newPeople = 0
    let daysUpdated = 0
    for (const [userId, { from, to }] of range) {
      const made = await db.query('INSERT INTO employees (org_id, id, joined) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [orgId, userId, from])
      newPeople += made.rowCount ?? 0
      daysUpdated += await rebuild(db, orgId, userId, addDays(from, -1), to, settings)
    }
    return { fetched: logs.length, inserted: inserted.length, newPeople, daysUpdated }
  })
}

async function rebuildMany(orgId: number, only?: string): Promise<number> {
  const settings = await getSettings(orgId)
  return transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock(727004, $1::int)', [orgId])
    const { rows } = await db.query<{ device_user_id: string; from: string; to: string }>(
      `SELECT device_user_id, min(scanned_at)::date::text AS from, max(scanned_at)::date::text AS to
       FROM device_logs WHERE org_id = $1 AND ($2::text IS NULL OR device_user_id = $2) GROUP BY 1`,
      [orgId, only ?? null],
    )
    let n = 0
    for (const r of rows) {
      const exists = await db.query('SELECT 1 FROM employees WHERE org_id = $1 AND id = $2', [orgId, r.device_user_id])
      if (exists.rows[0]) n += await rebuild(db, orgId, r.device_user_id, addDays(r.from, -1), r.to, settings)
    }
    return n
  })
}

/** Re-derives every stored day of a business, for after the shift times change. */
export const rebuildAll = (orgId: number) => rebuildMany(orgId)
/** Re-derives one person's days, for after their shift changes. */
export const rebuildEmployee = (orgId: number, id: string) => rebuildMany(orgId, id)

const running = new Set<number>()

/** Reads the machine and stores what is new. Only one runs at a time for a business. */
export async function pullFromDevice(orgId: number, source: 'pull' | 'push' = 'pull'): Promise<IngestResult> {
  const settings = await getSettings(orgId)
  if (!settings.deviceIp) throw badRequest('Add the machine\'s IP address in Settings first.')
  if (running.has(orgId)) throw new HttpError(409, 'A sync is already running.')
  running.add(orgId)
  const { rows } = await pool.query('INSERT INTO device_syncs (org_id, source) VALUES ($1, $2) RETURNING id', [orgId, source])
  const id = rows[0].id
  try {
    const logs = await client.fetchLogs(settings.deviceIp, Number(settings.devicePort))
    const result = await ingestLogs(orgId, logs)
    await pool.query('UPDATE device_syncs SET finished_at = now(), ok = TRUE, fetched = $2, inserted = $3 WHERE id = $1', [
      id, result.fetched, result.inserted,
    ])
    return result
  } catch (e) {
    await pool.query('UPDATE device_syncs SET finished_at = now(), ok = FALSE, error = $2 WHERE id = $1', [
      id, e instanceof Error ? e.message.slice(0, 500) : 'Unknown error',
    ])
    throw e
  } finally {
    running.delete(orgId)
  }
}

export async function testDevice(orgId: number) {
  const settings = await getSettings(orgId)
  if (!settings.deviceIp) throw badRequest('Add the machine\'s IP address in Settings first.')
  return client.ping(settings.deviceIp, Number(settings.devicePort))
}

export async function deviceStatus(orgId: number) {
  const settings = await getSettings(orgId)
  const last = (await pool.query(
    `SELECT source, started_at, finished_at, ok, fetched, inserted, error FROM device_syncs WHERE org_id = $1 ORDER BY id DESC LIMIT 1`,
    [orgId],
  )).rows[0]
  const lastOk = (await pool.query(`SELECT finished_at FROM device_syncs WHERE org_id = $1 AND ok ORDER BY id DESC LIMIT 1`, [orgId])).rows[0]
  const key = (await pool.query('SELECT device_key_hash IS NOT NULL AS has FROM organizations WHERE id = $1', [orgId])).rows[0]
  return {
    configured: !!settings.deviceIp,
    autoSyncMinutes: config.deviceSyncMinutes,
    pushEnabled: !!key?.has,
    lastSync: last
      ? { source: last.source, at: last.finished_at ?? last.started_at, ok: last.ok, fetched: last.fetched, inserted: last.inserted, error: last.error }
      : null,
    lastSuccessAt: lastOk?.finished_at ?? null,
  }
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex')

/** Makes a new key for a business's bridge to push scans with. The old one stops working. It is shown only once. */
export async function rotateDeviceKey(orgId: number) {
  const key = `zk_${randomBytes(24).toString('base64url')}`
  await pool.query('UPDATE organizations SET device_key_hash = $2 WHERE id = $1', [orgId, sha(key)])
  return key
}

/** Which business a pushed batch belongs to, from the key it was sent with. */
export async function orgForDeviceKey(key: string): Promise<number | null> {
  if (!key) return null
  return (await pool.query('SELECT id FROM organizations WHERE device_key_hash = $1', [sha(key)])).rows[0]?.id ?? null
}

let timer: NodeJS.Timeout | undefined

/** Pulls from every business's machine on a timer, for those that have an address saved in Settings. */
export function startDeviceScheduler() {
  if (config.deviceSyncMinutes <= 0) return
  timer = setInterval(async () => {
    const orgs = (await pool.query('SELECT id FROM organizations ORDER BY id')).rows as { id: number }[]
    for (const { id } of orgs) {
      try {
        if ((await getSettings(id)).deviceIp) await pullFromDevice(id, 'pull')
      } catch (e) {
        console.warn(`Automatic sync failed for business ${id}:`, e instanceof Error ? e.message : e)
      }
    }
  }, config.deviceSyncMinutes * 60_000)
  timer.unref()
}
export const stopDeviceScheduler = () => clearInterval(timer)

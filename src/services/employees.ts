import { pool, type Db } from '../db.js'
import type { EmployeeDto, Schedule, StaffRole } from '../types.js'

interface Row {
  id: string
  name: string
  job: string
  salary: number | null
  joined: string
  removed_last_day: string | null
  removed_by: StaffRole | null
}

export async function loadEmployees(orgId: number, db: Db = pool, onlyId?: string): Promise<EmployeeDto[]> {
  const where = onlyId ? 'WHERE org_id = $1 AND id = $2' : 'WHERE org_id = $1'
  const params = onlyId ? [orgId, onlyId] : [orgId]
  const employees = (await db.query<Row>(
    `SELECT id, name, job, salary, joined, removed_last_day, removed_by FROM employees ${where} ORDER BY length(id), id`,
    params,
  )).rows
  const schedules = (await db.query<{ employee_id: string; from_date: string; shift: Schedule['shift']; weekly_off: number | null }>(
    `SELECT employee_id, from_date, shift, weekly_off FROM schedules ${onlyId ? 'WHERE org_id = $1 AND employee_id = $2' : 'WHERE org_id = $1'} ORDER BY from_date`,
    params,
  )).rows
  const byEmployee = new Map<string, Schedule[]>()
  for (const s of schedules) {
    const list = byEmployee.get(s.employee_id) ?? []
    list.push({ from: s.from_date, shift: s.shift, weeklyOff: s.weekly_off })
    byEmployee.set(s.employee_id, list)
  }
  return employees.map((e) => ({
    id: e.id,
    name: e.name,
    role: e.job,
    salary: e.salary,
    joined: e.joined,
    schedules: byEmployee.get(e.id) ?? [],
    ...(e.removed_last_day && e.removed_by ? { removed: { lastDay: e.removed_last_day, by: e.removed_by } } : {}),
  }))
}

export async function loadEmployee(orgId: number, id: string, db: Db = pool) {
  return (await loadEmployees(orgId, db, id))[0] ?? null
}

/**
 * Deletes removed people for good: their details, shifts, leaves, scans and login account.
 * Only people who are already removed can be deleted; `ids` limits it to some of them.
 */
export async function deleteForever(db: Db, orgId: number | null, ids: string[] | null, olderThanDays: number | null): Promise<number> {
  const found = await db.query<{ org_id: number; id: string }>(
    `SELECT org_id, id FROM employees
     WHERE removed_last_day IS NOT NULL
       AND ($1::int IS NULL OR org_id = $1)
       AND ($2::text[] IS NULL OR id = ANY($2))
       AND ($3::int IS NULL OR removed_at < now() - ($3 || ' days')::interval)`,
    [orgId, ids, olderThanDays],
  )
  for (const e of found.rows) {
    await db.query('DELETE FROM users WHERE org_id = $1 AND employee_id = $2', [e.org_id, e.id]) // its sign-in tokens go with it
    await db.query('DELETE FROM device_logs WHERE org_id = $1 AND device_user_id = $2', [e.org_id, e.id])
    await db.query('DELETE FROM employees WHERE org_id = $1 AND id = $2', [e.org_id, e.id]) // shifts, leaves, punches cascade
  }
  return found.rows.length
}

export const REMOVED_KEPT_DAYS = 30

/** Runs the 30-day clean-up at most once an hour per running copy of the server. */
let lastPurge = 0
export async function purgeRemovedPeople(force = false) {
  if (!force && Date.now() - lastPurge < 3600_000) return 0
  lastPurge = Date.now()
  const n = await deleteForever(pool, null, null, REMOVED_KEPT_DAYS)
  if (n) console.log(`Deleted ${n} people who were removed more than ${REMOVED_KEPT_DAYS} days ago.`)
  return n
}

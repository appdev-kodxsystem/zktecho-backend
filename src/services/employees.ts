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

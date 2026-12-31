import { Router } from 'express'
import { z } from 'zod'
import { pool, transaction } from '../db.js'
import { badRequest, conflict, notFound } from '../lib/errors.js'
import { addDays, isRealDate, nowLocal } from '../lib/time.js'
import { me, orgOf, staffOnly } from '../middleware/auth.js'
import { rebuildEmployee } from '../services/device.js'
import { deleteForever, loadEmployee } from '../services/employees.js'
import { revokeAllRefreshTokens } from '../services/tokens.js'
import type { StaffRole } from '../types.js'

export const employees = Router()
employees.use(staffOnly)

const date = z.string().refine(isRealDate, 'Enter a real date.')
const machineId = z.string().trim().regex(/^[A-Za-z0-9_-]{1,24}$/, 'A machine user ID is letters, numbers, - or _ (up to 24).')

const staffRole = (req: Parameters<typeof me>[0]) => me(req).role as StaffRole

async function mustExist(orgId: number, id: string) {
  const e = await loadEmployee(orgId, id)
  if (!e) throw notFound('That employee does not exist.')
  return e
}

/** Adds someone by their machine user ID, for when the machine is not connected yet. */
employees.post('/', async (req, res) => {
  const { id } = z.object({ id: machineId }).parse(req.body)
  const created = await pool.query(
    'INSERT INTO employees (org_id, id, joined) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING id',
    [orgOf(req), id, nowLocal().date],
  )
  if (created.rowCount === 0) throw conflict(`User ID ${id} already exists.`)
  res.status(201).json({ employee: await loadEmployee(orgOf(req), id) })
})

const saveBody = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(60),
  role: z.string().trim().max(40).default(''),
  salary: z.number().int('Salary must be a whole number.').min(1, 'Enter a salary.').max(100_000_000),
  joined: date,
  schedules: z
    .array(
      z.object({
        from: date,
        shift: z.enum(['morning', 'evening']),
        weeklyOff: z.number().int().min(0).max(6).nullable(),
      }),
    )
    .min(1, 'Choose a shift.')
    .max(500),
})

/** Fills in or changes the details the machine cannot provide. */
employees.put('/:id', async (req, res) => {
  const id = String(req.params.id)
  const orgId = orgOf(req)
  const body = saveBody.parse(req.body)
  const today = nowLocal().date
  if (body.joined > today) throw badRequest('The joining date cannot be in the future.')
  const froms = body.schedules.map((s) => s.from)
  if (new Set(froms).size !== froms.length) throw badRequest('Two shifts cannot start on the same day.')
  const schedules = [...body.schedules].sort((a, b) => a.from.localeCompare(b.from))

  await transaction(async (db) => {
    const found = await db.query('SELECT removed_last_day FROM employees WHERE org_id = $1 AND id = $2 FOR UPDATE', [orgId, id])
    if (!found.rows[0]) throw notFound('That employee does not exist.')
    if (found.rows[0].removed_last_day && body.joined > found.rows[0].removed_last_day)
      throw badRequest('The joining date is after the last working day.')
    await db.query(
      'UPDATE employees SET name = $3, job = $4, salary = $5, joined = $6, updated_at = now() WHERE org_id = $1 AND id = $2',
      [orgId, id, body.name, body.role, body.salary, body.joined],
    )
    await db.query('DELETE FROM schedules WHERE org_id = $1 AND employee_id = $2', [orgId, id])
    for (const s of schedules)
      await db.query('INSERT INTO schedules (org_id, employee_id, from_date, shift, weekly_off) VALUES ($1, $2, $3, $4, $5)', [
        orgId, id, s.from, s.shift, s.weeklyOff,
      ])
  })
  await rebuildEmployee(orgId, id) // a new shift can change which day an after-midnight scan belongs to
  res.json({ employee: await loadEmployee(orgOf(req), id) })
})

employees.post('/:id/remove', async (req, res) => {
  const id = String(req.params.id)
  const orgId = orgOf(req)
  const { lastDay } = z.object({ lastDay: date }).parse(req.body)
  const e = await mustExist(orgId, id)
  if (e.removed) throw conflict('This person is already removed.')
  if (lastDay > nowLocal().date) throw badRequest('The last working day cannot be in the future.')
  if (lastDay < e.joined) throw badRequest('The last working day is before they joined.')
  await transaction(async (db) => {
    await db.query(
      'UPDATE employees SET removed_last_day = $3, removed_by = $4, removed_at = now(), updated_at = now() WHERE org_id = $1 AND id = $2',
      [orgId, id, lastDay, staffRole(req)],
    )
    // Their login stops working with them.
    const turnedOff = await db.query('UPDATE users SET active = FALSE WHERE org_id = $1 AND employee_id = $2 RETURNING id', [orgId, id])
    for (const u of turnedOff.rows) await revokeAllRefreshTokens(u.id, db)
  })
  res.json({ employee: await loadEmployee(orgOf(req), id) })
})

employees.post('/:id/restore', async (req, res) => {
  const id = String(req.params.id)
  const orgId = orgOf(req)
  const e = await mustExist(orgId, id)
  if (!e.removed) throw conflict('This person is not removed.')
  await pool.query(
    'UPDATE employees SET removed_last_day = NULL, removed_by = NULL, removed_at = NULL, updated_at = now() WHERE org_id = $1 AND id = $2',
    [orgId, id],
  )
  res.json({ employee: await loadEmployee(orgOf(req), id) })
})

employees.delete('/:id', async (req, res) => {
  const id = String(req.params.id)
  const orgId = orgOf(req)
  const e = await mustExist(orgId, id)
  if (!e.removed) throw conflict('Remove this person first. Only removed people can be deleted for good.')
  await transaction(async (db) => void (await deleteForever(db, orgId, [id], null)))
  res.json({ ok: true })
})

const leaveBody = z.object({ reason: z.string().trim().max(120).default('') })

employees.put('/:id/leaves/:date', async (req, res) => {
  const id = String(req.params.id)
  const day = String(req.params.date)
  if (!isRealDate(day)) throw badRequest('Enter a real date.')
  const orgId = orgOf(req)
  const { reason } = leaveBody.parse(req.body ?? {})
  const e = await mustExist(orgId, id)
  const today = nowLocal().date
  if (day > today) throw badRequest('Paid leave can only be marked for today or a past day.')
  if (day < e.joined) throw badRequest('That day is before they joined.')
  if (day < addDays(today, -400)) throw badRequest('That day is too far back.')
  const by = staffRole(req)
  await pool.query(
    `INSERT INTO leaves (org_id, employee_id, date, by_role, marked_on, reason) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (org_id, employee_id, date) DO UPDATE SET by_role = EXCLUDED.by_role, marked_on = EXCLUDED.marked_on, reason = EXCLUDED.reason`,
    [orgId, id, day, by, today, reason],
  )
  res.json({ leave: { employeeId: id, date: day, by, markedOn: today, reason } })
})

employees.delete('/:id/leaves/:date', async (req, res) => {
  const day = String(req.params.date)
  if (!isRealDate(day)) throw badRequest('Enter a real date.')
  const orgId = orgOf(req)
  await mustExist(orgId, String(req.params.id))
  await pool.query('DELETE FROM leaves WHERE org_id = $1 AND employee_id = $2 AND date = $3', [orgId, String(req.params.id), day])
  res.status(204).end()
})

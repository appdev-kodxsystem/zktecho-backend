import { Router } from 'express'
import { pool } from '../db.js'
import { addMonths, monthOf, nowLocal } from '../lib/time.js'
import { loadEmployees, purgeRemovedPeople } from '../services/employees.js'
import { getSettings, withoutDevice } from '../services/settings.js'
import { me, orgOf } from '../middleware/auth.js'
import { businessesOf } from '../services/organizations.js'

export const data = Router()

/** The most months the app keeps on screen. */
const MAX_MONTHS = 12

/**
 * Everything the screens work from. Managers get everyone; an employee gets only their own record.
 * Late days, pay and slips are worked out in the browser from this, so they always match what is shown.
 */
data.get('/', async (req, res) => {
  void purgeRemovedPeople().catch(() => {}) // on hosting without timers, the 30-day clean-up runs here (at most hourly)
  const user = me(req)
  const orgId = orgOf(req)
  const own = user.role === 'employee' ? (user.employeeId ?? '') : null
  const now = nowLocal()

  const [employees, settings] = await Promise.all([loadEmployees(orgId, pool, own ?? undefined), getSettings(orgId)])

  const earliest = (
    await pool.query<{ first: string | null }>(
      `SELECT LEAST(
         (SELECT min(joined) FROM employees WHERE org_id = $1 ${own !== null ? 'AND id = $2' : ''}),
         (SELECT min(date) FROM punches WHERE org_id = $1 ${own !== null ? 'AND employee_id = $2' : ''})
       ) AS first`,
      own !== null ? [orgId, own] : [orgId],
    )
  ).rows[0].first
  const current = monthOf(now.date)
  const months = [current]
  for (let m = addMonths(current, -1); earliest && m >= monthOf(earliest) && months.length < MAX_MONTHS; m = addMonths(m, -1))
    months.push(m)

  const from = `${months.at(-1)}-01`
  const filter = own !== null ? 'AND employee_id = $3' : ''
  const params = own !== null ? [from, orgId, own] : [from, orgId]
  const punches = (
    await pool.query(`SELECT employee_id, date, in_minutes, out_minutes FROM punches WHERE date >= $1 AND org_id = $2 ${filter} ORDER BY date, employee_id`, params)
  ).rows.map((p) => ({ userId: p.employee_id, date: p.date, in: p.in_minutes, out: p.out_minutes }))
  const leaves = (
    await pool.query(`SELECT employee_id, date, by_role, marked_on, reason FROM leaves WHERE date >= $1 AND org_id = $2 ${filter} ORDER BY date`, params)
  ).rows.map((l) => ({ employeeId: l.employee_id, date: l.date, by: l.by_role, markedOn: l.marked_on, reason: l.reason }))

  res.json({
    now,
    months,
    settings: user.role === 'employee' ? withoutDevice(settings) : settings,
    employees,
    punches,
    leaves,
    org: { id: orgId, name: settings.restaurant },
    // An owner may have several businesses; this feeds the switcher.
    ...(user.role === 'superadmin' ? { businesses: await businessesOf(user.id) } : {}),
  })
})

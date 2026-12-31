import { beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../src/db.js'
import { purgeRemovedPeople } from '../src/services/employees.js'
import { addDays, nowLocal } from '../src/lib/time.js'
import { api, bearer, fullEmployee, makeUser, resetDb, setupSuperadmin } from './helpers.js'

beforeEach(resetDb)
const today = () => nowLocal().date

async function world() {
  const boss = await setupSuperadmin()
  const t = bearer(boss.accessToken)
  for (const id of ['7', '8']) await api().post('/api/employees').set(t).send({ id }).expect(201)
  await api().put('/api/employees/7').set(t).send(fullEmployee({ joined: addDays(today(), -40), schedules: [{ from: addDays(today(), -40), shift: 'morning', weeklyOff: 2 }] })).expect(200)
  await api().put('/api/employees/8').set(t).send(fullEmployee({ name: 'Hamza', salary: 40000, joined: addDays(today(), -40), schedules: [{ from: addDays(today(), -40), shift: 'evening', weeklyOff: null }] })).expect(200)
  const org = (await pool.query('SELECT min(id) AS id FROM organizations')).rows[0].id
  await pool.query("INSERT INTO punches (org_id, employee_id, date, in_minutes, out_minutes) VALUES ($2, '7', $1, 540, 1020), ($2, '8', $1, 1020, 1500)", [addDays(today(), -1), org])
  return { boss, t }
}

describe('GET /api/data', () => {
  it('gives managers everyone, with the month list and the clock', async () => {
    const { t } = await world()
    const res = await api().get('/api/data').set(t)
    expect(res.status).toBe(200)
    expect(res.body.now.date).toBe(today())
    expect(res.body.months[0]).toBe(today().slice(0, 7))
    expect(res.body.employees.map((e: { id: string }) => e.id)).toEqual(['7', '8'])
    expect(res.body.employees[0]).toMatchObject({ name: 'Bilal Ahmed', role: 'Line cook', salary: 52000 })
    expect(res.body.punches).toHaveLength(2)
    expect(res.body.settings.shifts.morning).toMatchObject({ start: 540, end: 1020 })
  })
  it('gives an employee only their own record, and hides the machine address', async () => {
    const { boss, t } = await world()
    await api().put('/api/settings').set(t).send({ ...(await api().get('/api/data').set(t)).body.settings, deviceIp: '192.168.1.50' }).expect(200)
    const emp = await makeUser(boss.accessToken, { name: 'Bilal', email: 'bilal@example.com', role: 'employee', employeeId: '7' })
    const res = await api().get('/api/data').set(bearer(emp.accessToken))
    expect(res.body.employees.map((e: { id: string }) => e.id)).toEqual(['7'])
    expect(res.body.punches.every((p: { userId: string }) => p.userId === '7')).toBe(true)
    expect(res.body.settings.deviceIp).toBe('')
    expect(JSON.stringify(res.body)).not.toContain('Hamza')
  })
  it('keeps pending people (machine ID only) visible to managers', async () => {
    const { t } = await world()
    await api().post('/api/employees').set(t).send({ id: '9' }).expect(201)
    const res = await api().get('/api/data').set(t)
    const pending = res.body.employees.find((e: { id: string }) => e.id === '9')
    expect(pending).toMatchObject({ name: '', salary: null, schedules: [] })
  })
})

describe('employees', () => {
  it('saves details, replaces the shift history, and validates', async () => {
    const { t } = await world()
    const put = (b: object, id = '7') => api().put(`/api/employees/${id}`).set(t).send(b)
    const d = addDays(today(), -10)
    const res = await put(fullEmployee({ name: '  Bilal A  ', joined: addDays(today(), -40), schedules: [
      { from: addDays(today(), -40), shift: 'morning', weeklyOff: 2 },
      { from: d, shift: 'evening', weeklyOff: null },
    ] }))
    expect(res.status).toBe(200)
    expect(res.body.employee.name).toBe('Bilal A')
    expect(res.body.employee.schedules.map((s: { shift: string }) => s.shift)).toEqual(['morning', 'evening'])
    expect((await put(fullEmployee({ name: '' }))).status).toBe(400)
    expect((await put(fullEmployee({ salary: 0 }))).status).toBe(400)
    expect((await put(fullEmployee({ salary: 10.5 }))).status).toBe(400)
    expect((await put(fullEmployee({ joined: addDays(today(), 3) }))).status).toBe(400)
    expect((await put(fullEmployee({ schedules: [] }))).status).toBe(400)
    expect((await put(fullEmployee({ schedules: [{ from: d, shift: 'night', weeklyOff: null }] }))).status).toBe(400)
    expect((await put(fullEmployee({ schedules: [{ from: d, shift: 'morning', weeklyOff: 7 }] }))).status).toBe(400)
    expect((await put(fullEmployee({ schedules: [{ from: d, shift: 'morning', weeklyOff: null }, { from: d, shift: 'evening', weeklyOff: null }] }))).status).toBe(400)
    expect((await put(fullEmployee(), '404')).status).toBe(404)
  })
  it('refuses duplicate and malformed machine IDs', async () => {
    const { t } = await world()
    expect((await api().post('/api/employees').set(t).send({ id: '7' })).status).toBe(409)
    expect((await api().post('/api/employees').set(t).send({ id: 'a b' })).status).toBe(400)
  })
  it('removes with a last day, records who did it, turns off their login, and restores', async () => {
    const { boss, t } = await world()
    const emp = await makeUser(boss.accessToken, { name: 'Bilal', email: 'bilal@example.com', role: 'employee', employeeId: '7' })
    const last = addDays(today(), -2)
    const res = await api().post('/api/employees/7/remove').set(t).send({ lastDay: last })
    expect(res.body.employee.removed).toEqual({ lastDay: last, by: 'superadmin' })
    expect((await api().get('/api/data').set(bearer(emp.accessToken))).status).toBe(401)
    expect((await api().post('/api/employees/7/remove').set(t).send({ lastDay: last })).status).toBe(409)
    expect((await api().post('/api/employees/8/remove').set(t).send({ lastDay: addDays(today(), 1) })).status).toBe(400)
    expect((await api().post('/api/employees/8/remove').set(t).send({ lastDay: addDays(today(), -400) })).status).toBe(400)
    const back = await api().post('/api/employees/7/restore').set(t)
    expect(back.body.employee.removed).toBeUndefined()
    expect((await api().post('/api/employees/7/restore').set(t)).status).toBe(409)
  })
  it('deletes a removed person for good, with their login and records, and refuses anyone not removed', async () => {
    const { boss, t } = await world()
    await makeUser(boss.accessToken, { name: 'Bilal', email: 'bilal@example.com', role: 'employee', employeeId: '7' })
    expect((await api().delete('/api/employees/7').set(t)).status).toBe(409) // not removed yet
    await api().post('/api/employees/7/remove').set(t).send({ lastDay: addDays(today(), -2) }).expect(200)
    await api().delete('/api/employees/7').set(t).expect(200)
    expect((await api().delete('/api/employees/7').set(t)).status).toBe(404)
    const left = (n: string) => pool.query(n)
    expect((await left("SELECT 1 FROM employees WHERE id = '7'")).rowCount).toBe(0)
    expect((await left("SELECT 1 FROM punches WHERE employee_id = '7'")).rowCount).toBe(0)
    expect((await left("SELECT 1 FROM users WHERE email = 'bilal@example.com'")).rowCount).toBe(0)
    expect((await left("SELECT 1 FROM employees WHERE id = '8'")).rowCount).toBe(1) // others untouched
  })
  it('clears people removed more than 30 days ago and keeps newer ones', async () => {
    const { t } = await world()
    for (const id of ['7', '8']) await api().post(`/api/employees/${id}/remove`).set(t).send({ lastDay: addDays(today(), -2) }).expect(200)
    await pool.query("UPDATE employees SET removed_at = now() - interval '31 days' WHERE id = '7'")
    await pool.query("UPDATE employees SET removed_at = now() - interval '29 days' WHERE id = '8'")
    expect(await purgeRemovedPeople(true)).toBe(1)
    expect((await pool.query('SELECT id FROM employees ORDER BY id')).rows.map((r) => r.id)).toEqual(['8'])
  })
  it('marks and cancels paid leave', async () => {
    const { t } = await world()
    const day = addDays(today(), -1)
    const res = await api().put(`/api/employees/7/leaves/${day}`).set(t).send({ reason: ' Sick ' })
    expect(res.body.leave).toEqual({ employeeId: '7', date: day, by: 'superadmin', markedOn: today(), reason: 'Sick' })
    expect((await api().get('/api/data').set(t)).body.leaves).toHaveLength(1)
    expect((await api().put(`/api/employees/7/leaves/${addDays(today(), 1)}`).set(t).send({})).status).toBe(400)
    expect((await api().put(`/api/employees/7/leaves/${addDays(today(), -90)}`).set(t).send({})).status).toBe(400)
    expect((await api().put('/api/employees/7/leaves/2026-02-30').set(t).send({})).status).toBe(400)
    await api().delete(`/api/employees/7/leaves/${day}`).set(t).expect(204)
    expect((await api().get('/api/data').set(t)).body.leaves).toHaveLength(0)
  })
  it('records which role marked leave', async () => {
    const { boss } = await world()
    const admin = await makeUser(boss.accessToken, { name: 'Ana', email: 'ana@example.com', role: 'admin' })
    const day = addDays(today(), -1)
    const res = await api().put(`/api/employees/7/leaves/${day}`).set(bearer(admin.accessToken)).send({})
    expect(res.body.leave.by).toBe('admin')
  })
  it('keeps employees out of every manager endpoint', async () => {
    const { boss } = await world()
    const emp = await makeUser(boss.accessToken, { name: 'Bilal', email: 'bilal@example.com', role: 'employee', employeeId: '7' })
    const t = bearer(emp.accessToken)
    const day = addDays(today(), -1)
    for (const res of [
      await api().post('/api/employees').set(t).send({ id: '55' }),
      await api().put('/api/employees/7').set(t).send(fullEmployee({ salary: 999999 })),
      await api().post('/api/employees/7/remove').set(t).send({ lastDay: day }),
      await api().put(`/api/employees/7/leaves/${day}`).set(t).send({}),
      await api().get('/api/device/status').set(t),
      await api().post('/api/device/sync').set(t),
      await api().put('/api/settings').set(t).send({}),
    ]) expect(res.status).toBe(403)
  })
})

describe('settings', () => {
  const good = async (t: Record<string, string>) => (await api().get('/api/data').set(t)).body.settings
  it('only a super admin can save, and rules are enforced', async () => {
    const { boss, t } = await world()
    const admin = await makeUser(boss.accessToken, { name: 'Ana', email: 'ana@example.com', role: 'admin' })
    const s = await good(t)
    expect((await api().put('/api/settings').set(bearer(admin.accessToken)).send(s)).status).toBe(403)
    const saved = await api().put('/api/settings').set(t).send({ ...s, restaurant: ' Karahi Grill ', graceMinutes: 10, lateRule: 'fixed', lateFixedAmount: 300 })
    expect(saved.status).toBe(200)
    expect(saved.body.settings).toMatchObject({ restaurant: 'Karahi Grill', graceMinutes: 10, lateRule: 'fixed', lateFixedAmount: 300 })
    const bad = (patch: object) => api().put('/api/settings').set(t).send({ ...s, ...patch })
    expect((await bad({ restaurant: ' ' })).status).toBe(400)
    expect((await bad({ graceMinutes: -1 })).status).toBe(400)
    expect((await bad({ lateRule: 'whatever' })).status).toBe(400)
    expect((await bad({ lateCountDays: 2 })).status).toBe(400)
    expect((await bad({ devicePort: '99999' })).status).toBe(400)
    expect((await bad({ deviceIp: 'not an ip!' })).status).toBe(400)
    expect((await bad({ shifts: { ...s.shifts, morning: { ...s.shifts.morning, start: 3 * 60 } } })).status).toBe(400) // too early
    expect((await bad({ shifts: { ...s.shifts, morning: { ...s.shifts.morning, end: 11 * 60 } } })).status).toBe(400) // 2 hours
    expect((await bad({ shifts: { ...s.shifts, evening: { ...s.shifts.evening, start: 10 * 60 } } })).status).toBe(400) // evening cannot start at 10
  })
})

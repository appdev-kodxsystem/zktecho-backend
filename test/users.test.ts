import { beforeEach, describe, expect, it } from 'vitest'
import { api, bearer, fullEmployee, makeUser, resetDb, setupSuperadmin } from './helpers.js'

beforeEach(resetDb)

async function world() {
  const boss = await setupSuperadmin()
  await api().post('/api/employees').set(bearer(boss.accessToken)).send({ id: '7' }).expect(201)
  await api().put('/api/employees/7').set(bearer(boss.accessToken)).send(fullEmployee()).expect(200)
  const admin = await makeUser(boss.accessToken, { name: 'Ana', email: 'ana@example.com', role: 'admin' })
  return { boss, admin }
}

describe('employee accounts', () => {
  it('a manager creates employee accounts inside their business', async () => {
    const { boss } = await world()
    const emp = await api().post('/api/users').set(bearer(boss.accessToken)).send({ name: 'Bilal', email: 'bilal@example.com', password: 'Temp1234', role: 'employee', employeeId: '7' })
    expect(emp.status).toBe(201)
    expect(emp.body.user).toMatchObject({ role: 'employee', employeeId: '7', mustChangePassword: true, orgName: 'Karahi House' })
    const list = await api().get('/api/users').set(bearer(boss.accessToken))
    expect(list.body.users.map((u: { email: string }) => u.email)).toEqual(['bilal@example.com']) // admins are listed under the business, not here
  })
  it('an admin manages employee accounts only', async () => {
    const { admin } = await world()
    const asAdmin = (b: object) => api().post('/api/users').set(bearer(admin.accessToken)).send({ password: 'Temp1234', ...b })
    expect((await asAdmin({ name: 'X', email: 'x@example.com', role: 'admin' })).status).toBe(403)
    expect((await asAdmin({ name: 'X', email: 'x@example.com', role: 'superadmin' })).status).toBe(403)
    expect((await asAdmin({ name: 'Bilal', email: 'bilal@example.com', role: 'employee', employeeId: '7' })).status).toBe(201)
    const list = await api().get('/api/users').set(bearer(admin.accessToken))
    expect(list.body.users.map((u: { role: string }) => u.role)).toEqual(['employee'])
  })
  it('employees cannot reach the user list', async () => {
    const { boss } = await world()
    const emp = await makeUser(boss.accessToken, { name: 'Bilal', email: 'bilal@example.com', role: 'employee', employeeId: '7' })
    expect((await api().get('/api/users').set(bearer(emp.accessToken))).status).toBe(403)
  })
  it('validates: employee link, duplicates, one account per employee', async () => {
    const { boss } = await world()
    const post = (b: object) => api().post('/api/users').set(bearer(boss.accessToken)).send({ password: 'Temp1234', ...b })
    expect((await post({ name: 'B', email: 'b@example.com', role: 'employee' })).status).toBe(400)
    expect((await post({ name: 'B', email: 'b@example.com', role: 'employee', employeeId: '999' })).status).toBe(400)
    expect((await post({ name: 'B', email: 'b@example.com', role: 'employee', employeeId: '7' })).status).toBe(201)
    expect((await post({ name: 'B2', email: 'b2@example.com', role: 'employee', employeeId: '7' })).status).toBe(409)
    expect((await post({ name: 'B3', email: 'B@example.com', role: 'employee', employeeId: '7' })).status).toBe(409)
  })
  it('turns off, deletes and resets only employee accounts of the same business', async () => {
    const { boss, admin } = await world()
    const emp = await makeUser(boss.accessToken, { name: 'Bilal', email: 'bilal@example.com', role: 'employee', employeeId: '7' })
    // The admin's own account and the super admin cannot be touched through this API.
    const bossId = (await api().get('/api/auth/me').set(bearer(boss.accessToken))).body.user.id
    for (const id of [admin.user.id, bossId]) {
      expect((await api().patch(`/api/users/${id}`).set(bearer(admin.accessToken)).send({ active: false })).status).toBe(404)
      expect((await api().patch(`/api/users/${id}`).set(bearer(boss.accessToken)).send({ active: false })).status).toBe(404)
      expect((await api().delete(`/api/users/${id}`).set(bearer(boss.accessToken))).status).toBe(404)
      expect((await api().post(`/api/users/${id}/reset-password`).set(bearer(admin.accessToken)).send({ password: 'Hacked123' })).status).toBe(404)
    }
    await api().patch(`/api/users/${emp.user.id}`).set(bearer(admin.accessToken)).send({ active: false }).expect(200)
    expect((await api().get('/api/data').set(bearer(emp.accessToken))).status).toBe(401)
    expect((await api().delete(`/api/users/${emp.user.id}`).set(bearer(admin.accessToken))).status).toBe(204)
  })
  it('resets a password and forces a new one', async () => {
    const { boss } = await world()
    const emp = await makeUser(boss.accessToken, { name: 'Bilal', email: 'bilal@example.com', role: 'employee', employeeId: '7' })
    await api().post(`/api/users/${emp.user.id}/reset-password`).set(bearer(boss.accessToken)).send({ password: 'Reset1234' }).expect(204)
    const blocked = await api().get('/api/data').set(bearer(emp.accessToken))
    expect(blocked.status).toBe(403)
    expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED')
    expect((await api().post('/api/auth/refresh').send({ refreshToken: emp.refreshToken })).status).toBe(401)
    expect((await api().post('/api/auth/login').send({ email: 'bilal@example.com', password: 'Passw0rd!x' })).status).toBe(401)
    const again = await api().post('/api/auth/login').send({ email: 'bilal@example.com', password: 'Reset1234' })
    expect(again.body.user.mustChangePassword).toBe(true)
  })
})

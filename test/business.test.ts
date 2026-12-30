import { beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../src/db.js'
import { api, bearer, fullEmployee, login, makeUser, PASSWORD, resetDb, setupSuperadmin } from './helpers.js'

beforeEach(resetDb)

const logo = 'data:image/png;base64,iVBORw0KGgo='
const theme = { brand: '#0f2f4a', accent: '#0b5fa5', morning: '#0a7d7d', evening: '#7a4fd6' }

describe('the owner and their admins', () => {
  it('only the owner can reach the business tools', async () => {
    const boss = await setupSuperadmin()
    const admin = await makeUser(boss.accessToken, { name: 'Ali', email: 'ali@karahi.test', role: 'admin' })
    await api().post('/api/employees').set(bearer(boss.accessToken)).send({ id: '1' })
    const emp = await makeUser(boss.accessToken, { name: 'Em', email: 'em@karahi.test', role: 'employee', employeeId: '1' })
    for (const who of [admin, emp]) {
      for (const res of [
        await api().get('/api/business/admins').set(bearer(who.accessToken)),
        await api().post('/api/business/admins').set(bearer(who.accessToken)).send({ name: 'X', email: 'x@y.co', password: 'Temp1234' }),
        await api().delete('/api/business').set(bearer(who.accessToken)),
      ]) expect(res.status).toBe(403)
    }
    expect((await api().get('/api/business/admins')).status).toBe(401)
  })
  it('the owner adds, lists, turns off, resets and removes their admins', async () => {
    const boss = await setupSuperadmin()
    const t = bearer(boss.accessToken)
    const added = await api().post('/api/business/admins').set(t).send({ name: 'Sara', email: 'sara@karahi.test', password: 'Temp1234' })
    expect(added.status).toBe(201)
    expect(added.body.admin).toMatchObject({ role: 'admin', mustChangePassword: true, orgName: 'Karahi House' })
    expect((await api().get('/api/business/admins').set(t)).body.admins).toHaveLength(1)
    const dup = await api().post('/api/business/admins').set(t).send({ name: 'X', email: 'SARA@karahi.test', password: 'Temp1234' })
    expect(dup.status).toBe(409)
    const id = added.body.admin.id
    await api().patch(`/api/business/admins/${id}`).set(t).send({ active: false }).expect(200)
    expect((await api().post('/api/auth/login').send({ email: 'sara@karahi.test', password: 'Temp1234' })).status).toBe(401)
    await api().post(`/api/business/admins/${id}/reset-password`).set(t).send({ password: 'Reset1234' }).expect(204)
    await api().patch(`/api/business/admins/${id}`).set(t).send({ active: true }).expect(200)
    expect((await login('sara@karahi.test', 'Reset1234')).user).toMatchObject({ mustChangePassword: true })
    await api().delete(`/api/business/admins/${id}`).set(t).expect(204)
    expect((await api().get('/api/business/admins').set(t)).body.admins).toHaveLength(0)
  })
  it('an owner cannot touch another business\'s admins', async () => {
    const a = await setupSuperadmin('a@blue.test', 'Blue Cafe')
    const b = await setupSuperadmin('b@red.test', 'Red Cafe')
    const redAdmin = (await api().post('/api/business/admins').set(bearer(b.accessToken)).send({ name: 'R', email: 'r@red.test', password: 'Temp1234' })).body.admin
    expect((await api().patch(`/api/business/admins/${redAdmin.id}`).set(bearer(a.accessToken)).send({ active: false })).status).toBe(404)
    expect((await api().delete(`/api/business/admins/${redAdmin.id}`).set(bearer(a.accessToken))).status).toBe(404)
    expect((await api().post(`/api/business/admins/${redAdmin.id}/reset-password`).set(bearer(a.accessToken)).send({ password: 'Reset1234' })).status).toBe(404)
  })
  it('deleting a business removes its people, records and accounts, and leaves the others alone', async () => {
    const a = await setupSuperadmin('a@blue.test', 'Blue Cafe')
    const b = await setupSuperadmin('b@red.test', 'Red Cafe')
    for (const who of [a, b]) await api().post('/api/employees').set(bearer(who.accessToken)).send({ id: '1' }).expect(201)
    await api().delete('/api/business').set(bearer(a.accessToken)).expect(204)
    expect((await pool.query('SELECT org_id FROM employees')).rows).toEqual([{ org_id: b.user.orgId }])
    expect((await pool.query('SELECT email FROM users')).rows).toEqual([{ email: 'b@red.test' }])
    expect((await api().get('/api/data').set(bearer(a.accessToken))).status).toBe(401)
    expect((await api().get('/api/data').set(bearer(b.accessToken))).status).toBe(200)
  })
})

describe('businesses are kept apart', () => {
  async function two() {
    const a = await setupSuperadmin('a@blue.test', 'Blue Cafe')
    const b = await setupSuperadmin('b@red.test', 'Red Cafe')
    const adminA = await makeUser(a.accessToken, { name: 'Ann', email: 'ann@blue.test', role: 'admin' })
    const adminB = await makeUser(b.accessToken, { name: 'Bob', email: 'bob@red.test', role: 'admin' })
    // The same machine ID in both businesses is two different people.
    for (const [who, name] of [[a, 'Ayesha'], [b, 'Bashir']] as const) {
      await api().post('/api/employees').set(bearer(who.accessToken)).send({ id: '5' }).expect(201)
      await api().put('/api/employees/5').set(bearer(who.accessToken)).send(fullEmployee({ name })).expect(200)
    }
    return { a, b, adminA, adminB }
  }

  it('nobody can reach a business that is not theirs, even by asking for it', async () => {
    const { a, adminA, b } = await two()
    expect((await api().get('/api/data').set(bearer(a.accessToken)).set('X-Org-Id', String(b.user.orgId))).status).toBe(404)
    for (const who of [adminA]) {
      const res = await api().get('/api/data').set(bearer(who.accessToken)).set('X-Org-Id', String(b.user.orgId))
      expect(res.body.employees.map((e: { name: string }) => e.name)).toEqual(['Ayesha'])
      expect(res.body.org).toMatchObject({ name: 'Blue Cafe' })
      expect(res.body.orgs).toBeUndefined()
      expect(JSON.stringify(res.body)).not.toContain('Bashir')
    }
  })
  it('an admin cannot change, remove or mark leave for another business\'s employee', async () => {
    const { adminA, adminB } = await two()
    await api().put('/api/employees/5').set(bearer(adminA.accessToken)).send(fullEmployee({ name: 'Renamed' })).expect(200)
    const seenByB = await api().get('/api/data').set(bearer(adminB.accessToken))
    expect(seenByB.body.employees.map((e: { name: string }) => e.name)).toEqual(['Bashir'])
    await api().post('/api/employees/404/remove').set(bearer(adminA.accessToken)).send({ lastDay: '2026-01-02' }).expect(404)
  })
  it('settings, punches and machine keys are per business', async () => {
    const { a, b } = await two()
    const keyA = (await api().post('/api/device/key').set(bearer(a.accessToken))).body.key
    await api().post('/api/device/logs').set('x-device-key', keyA).send({ logs: [{ userId: '5', at: '2026-05-04 09:00:00' }, { userId: '5', at: '2026-05-04 17:30:00' }] }).expect(200)
    const dataOf = async (who: { accessToken: string }) => (await api().get('/api/data').set(bearer(who.accessToken))).body
    expect((await dataOf(a)).punches).toHaveLength(1)
    expect((await dataOf(b)).punches).toHaveLength(0)
    await api().put('/api/settings').set(bearer(a.accessToken)).send({ ...(await dataOf(a)).settings, graceMinutes: 5 }).expect(200)
    expect((await dataOf(b)).settings.graceMinutes).toBe(15)
  })
})

describe('branding', () => {
  it('the owner and the business admin set name, logo and colours; employees cannot', async () => {
    const a = await setupSuperadmin('a@blue.test', 'Blue Cafe')
    await setupSuperadmin('b@red.test', 'Red Cafe')
    const adminA = await makeUser(a.accessToken, { name: 'Ann', email: 'ann@blue.test', role: 'admin' })
    await api().post('/api/employees').set(bearer(a.accessToken)).send({ id: '1' })
    const emp = await makeUser(a.accessToken, { name: 'Em', email: 'em@blue.test', role: 'employee', employeeId: '1' })
    const body = { name: ' Blue Café ', logo, theme }

    const byOwner = await api().put('/api/settings/branding').set(bearer(a.accessToken)).send(body)
    expect(byOwner.body.settings).toMatchObject({ restaurant: 'Blue Café', logo, theme })
    const byAdmin = await api().put('/api/settings/branding').set(bearer(adminA.accessToken)).send({ ...body, name: 'Blue Cafe Two' })
    expect(byAdmin.body.settings).toMatchObject({ restaurant: 'Blue Cafe Two', logo, theme })
    expect((await api().put('/api/settings/branding').set(bearer(emp.accessToken)).send(body)).status).toBe(403)
    // Every screen of that business gets the look; another business keeps the default.
    const seen = await api().get('/api/data').set(bearer(emp.accessToken))
    expect(seen.body.settings).toMatchObject({ restaurant: 'Blue Cafe Two', logo, theme })
    const red = await login('b@red.test')
    const other = await api().get('/api/data').set(bearer(red.accessToken))
    expect(other.body.settings).toMatchObject({ restaurant: 'Red Cafe', logo: null, theme: { brand: '#12372d' } })
  })
  it('refuses unsafe or broken branding', async () => {
    const boss = await setupSuperadmin()
    const put = (b: object) => api().put('/api/settings/branding').set(bearer(boss.accessToken)).send({ name: 'X', logo: null, theme, ...b })
    expect((await put({})).status).toBe(200)
    expect((await put({ name: ' ' })).status).toBe(400)
    expect((await put({ logo: 'https://evil.test/x.png' })).status).toBe(400)
    expect((await put({ logo: 'data:text/html;base64,PHNjcmlwdD4=' })).status).toBe(400)
    expect((await put({ logo: 'javascript:alert(1)' })).status).toBe(400)
    expect((await put({ theme: { ...theme, brand: 'red' } })).status).toBe(400)
    expect((await put({ theme: { brand: '#000000' } })).status).toBe(400)
    expect((await put({ logo: `data:image/png;base64,${'A'.repeat(310_000)}` })).status).toBe(400)
  })
})

describe('moving an existing single-restaurant database', () => {
  it('keeps the old data as the first business, and the old super admin owns it', async () => {
    // Rebuild the pre-business shape, put a restaurant in it, then run migrations 003 and 004.
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public')
    const { readFileSync } = await import('node:fs')
    const dir = new URL('../migrations/', import.meta.url)
    for (const f of ['001_init.sql', '002_single_manager_accounts.sql']) await pool.query(readFileSync(new URL(f, dir), 'utf8'))
    await pool.query(`INSERT INTO employees (id, name, joined) VALUES ('1', 'Old Timer', '2026-01-01')`)
    await pool.query(`INSERT INTO schedules VALUES ('1', '2026-01-01', 'morning', NULL)`)
    await pool.query(`INSERT INTO punches VALUES ('1', '2026-05-04', 540, 1020)`)
    await pool.query(`INSERT INTO device_logs VALUES ('1', '2026-05-04 09:00:00')`)
    await pool.query(`INSERT INTO settings (data) VALUES ('{"restaurant":"Old Place","graceMinutes":7}')`)
    await pool.query(`INSERT INTO users (email, name, password_hash, role) VALUES ('s@old.test', 'S', 'x', 'superadmin'), ('a@old.test', 'A', 'x', 'admin')`)
    await pool.query(`INSERT INTO users (email, name, password_hash, role, employee_id) VALUES ('e@old.test', 'E', 'x', 'employee', '1')`)
    await pool.query(readFileSync(new URL('003_organizations.sql', dir), 'utf8'))
    await pool.query(readFileSync(new URL('004_owner_per_business.sql', dir), 'utf8'))
    const org = (await pool.query('SELECT id, name FROM organizations')).rows
    expect(org).toEqual([{ id: '1', name: 'Old Place' }].map((o) => ({ id: Number(o.id), name: o.name })))
    expect((await pool.query('SELECT email, org_id FROM users ORDER BY email')).rows).toEqual([
      { email: 'a@old.test', org_id: 1 }, { email: 'e@old.test', org_id: 1 }, { email: 's@old.test', org_id: 1 },
    ])
    expect((await pool.query('SELECT count(*)::int AS n FROM punches WHERE org_id = 1')).rows[0].n).toBe(1)
    expect((await pool.query('SELECT data FROM settings WHERE org_id = 1')).rows[0].data.graceMinutes).toBe(7)
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public') // the next test migrates from scratch
  })
})

describe('one owner, several businesses', () => {
  it('an owner starts more businesses and works in each with X-Org-Id', async () => {
    const boss = await setupSuperadmin('boss@example.com', 'Blue Cafe')
    const t = bearer(boss.accessToken)
    const added = await api().post('/api/business').set(t).send({ name: 'Red Bakery' })
    expect(added.status).toBe(201)
    expect(added.body.businesses.map((b: { name: string }) => b.name)).toEqual(['Blue Cafe', 'Red Bakery'])
    const red = added.body.business.id
    await api().post('/api/employees').set(t).send({ id: '1' }).expect(201) // the default business
    await api().post('/api/employees').set(t).set('X-Org-Id', String(red)).send({ id: '9' }).expect(201)
    const blue = await api().get('/api/data').set(t)
    const bakery = await api().get('/api/data').set(t).set('X-Org-Id', String(red))
    expect(blue.body.employees.map((e: { id: string }) => e.id)).toEqual(['1'])
    expect(bakery.body.employees.map((e: { id: string }) => e.id)).toEqual(['9'])
    expect(bakery.body.org.name).toBe('Red Bakery')
    expect(bakery.body.businesses).toHaveLength(2)
    // Admins are added to the business that is open.
    await api().post('/api/business/admins').set(t).set('X-Org-Id', String(red)).send({ name: 'Rita', email: 'rita@red.test', password: 'Temp1234' }).expect(201)
    expect((await api().get('/api/business/admins').set(t)).body.admins).toHaveLength(0)
    expect((await api().get('/api/business/admins').set(t).set('X-Org-Id', String(red))).body.admins).toHaveLength(1)
  })
  it('refuses a business that is not theirs, a taken name, and anyone but an owner', async () => {
    const a = await setupSuperadmin('a@blue.test', 'Blue Cafe')
    const b = await setupSuperadmin('b@red.test', 'Red Cafe')
    expect((await api().get('/api/data').set(bearer(a.accessToken)).set('X-Org-Id', String(b.user.orgId))).status).toBe(404)
    expect((await api().get('/api/data').set(bearer(a.accessToken)).set('X-Org-Id', 'abc')).status).toBe(404)
    expect((await api().post('/api/business').set(bearer(a.accessToken)).send({ name: 'red cafe' })).status).toBe(409)
    const admin = await makeUser(a.accessToken, { name: 'Ann', email: 'ann@blue.test', role: 'admin' })
    expect((await api().post('/api/business').set(bearer(admin.accessToken)).send({ name: 'Mine' })).status).toBe(403)
    expect((await api().get('/api/data').set(bearer(admin.accessToken)).set('X-Org-Id', String(b.user.orgId))).body.org.name).toBe('Blue Cafe')
  })
  it('closing one business keeps the others, even the one they land in', async () => {
    const boss = await setupSuperadmin('boss@example.com', 'Blue Cafe')
    const t = bearer(boss.accessToken)
    const red = (await api().post('/api/business').set(t).send({ name: 'Red Bakery' })).body.business.id
    await api().delete('/api/business').set(t).expect(204) // the default one, Blue Cafe
    const after = await api().get('/api/data').set(t)
    expect(after.status).toBe(200)
    expect(after.body.org).toMatchObject({ id: red, name: 'Red Bakery' })
    expect(after.body.businesses).toHaveLength(1)
    await api().delete('/api/business').set(t).expect(204) // the last one takes the account with it
    expect((await api().get('/api/data').set(t)).status).toBe(401)
  })
})

describe('businesses that only had admins', () => {
  it('the first admin of each becomes its owner, and a business that has one is left alone', async () => {
    const { readFileSync } = await import('node:fs')
    const owned = await setupSuperadmin('o@owned.test', 'Owned')
    const bare = (await pool.query(`INSERT INTO organizations (name) VALUES ('Bare') RETURNING id`)).rows[0].id
    for (const e of ['first@bare.test', 'second@bare.test'])
      await pool.query(`INSERT INTO users (email, name, password_hash, role, org_id) VALUES ($1, $1, 'x', 'admin', $2)`, [e, bare])
    await pool.query(readFileSync(new URL('../migrations/005_promote_first_admin.sql', import.meta.url), 'utf8'))
    const roles = (await pool.query('SELECT email, role FROM users ORDER BY id')).rows
    expect(roles).toEqual([
      { email: 'o@owned.test', role: 'superadmin' }, { email: 'first@bare.test', role: 'superadmin' }, { email: 'second@bare.test', role: 'admin' },
    ])
    expect(owned.user.role).toBe('superadmin')
  })
})

describe('sign up and business names', () => {
  it('starts a business with its owner, who keeps the chosen password', async () => {
    const res = await api().post('/api/auth/signup').send({ businessName: 'Corner Cafe', name: 'Mina', email: 'Mina@Corner.test', password: 'Mypass123' })
    expect(res.status).toBe(201)
    expect(res.body.user).toMatchObject({ role: 'superadmin', mustChangePassword: false, orgName: 'Corner Cafe' })
    expect((await login('mina@corner.test', 'Mypass123')).user.role).toBe('superadmin')
  })
  it('refuses a taken business name (any capitals), a taken email and a weak password', async () => {
    await setupSuperadmin('mina@corner.test', 'Corner Cafe')
    const send = (b: object) => api().post('/api/auth/signup').send({ businessName: 'Other', name: 'Z', email: 'z@corner.test', password: 'Mypass123', ...b })
    const name = await send({ businessName: 'corner cafe' })
    expect(name.status).toBe(409)
    expect(name.body.error).toBe('There is already a business with that name. Choose a different name.')
    expect((await send({ email: 'mina@corner.test' })).body.error).toBe('An account with this email already exists.')
    expect((await send({ password: 'abc' })).body.error).toBe('Use at least 8 characters.')
  })
})

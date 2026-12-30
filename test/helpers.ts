import request from 'supertest'
import { createApp } from '../src/app.js'
import { pool } from '../src/db.js'
import { migrate } from '../src/migrate.js'

export const app = createApp()
export const api = () => request(app)

export async function resetDb() {
  await migrate()
  await pool.query(
    'TRUNCATE organizations, users, refresh_tokens, employees, schedules, leaves, punches, device_logs, device_syncs, settings RESTART IDENTITY CASCADE',
  )
}

export const PASSWORD = 'Passw0rd!x'
export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` })

/** Starts a business the way anyone does, from the sign-in page. They become its owner (super admin). */
export async function setupSuperadmin(email = 'boss@example.com', business = 'Karahi House') {
  const res = await api().post('/api/auth/signup').send({ businessName: business, name: 'Boss', email, password: PASSWORD })
  if (res.status !== 201) throw new Error(`signup failed: ${JSON.stringify(res.body)}`)
  return res.body as { accessToken: string; refreshToken: string; user: { id: number; role: string; orgId: number } }
}

export async function login(email: string, password = PASSWORD) {
  const res = await api().post('/api/auth/login').send({ email, password })
  return res.body as { accessToken: string; refreshToken: string; user: { id: number; role: string } }
}

/**
 * Creates an account and signs the person in with a password of their own. Admins are added by the owner,
 * employees by a manager of the business.
 */
export async function makeUser(
  token: string,
  body: { name: string; email: string; role: 'employee' | 'admin'; employeeId?: string },
) {
  const created =
    body.role === 'admin'
      ? await api().post('/api/business/admins').set(bearer(token)).send({ name: body.name, email: body.email, password: 'Temp1234' })
      : await api().post('/api/users').set(bearer(token)).send({ ...body, password: 'Temp1234' })
  if (created.status !== 201) throw new Error(`makeUser failed: ${JSON.stringify(created.body)}`)
  const first = await login(body.email, 'Temp1234')
  const changed = await api().post('/api/auth/change-password').set(bearer(first.accessToken)).send({ currentPassword: 'Temp1234', newPassword: PASSWORD })
  return changed.body as { accessToken: string; refreshToken: string; user: { id: number } }
}

export const fullEmployee = (over: Record<string, unknown> = {}) => ({
  name: 'Bilal Ahmed',
  role: 'Line cook',
  salary: 52000,
  joined: '2026-01-01',
  schedules: [{ from: '2026-01-01', shift: 'morning', weeklyOff: 2 }],
  ...over,
})

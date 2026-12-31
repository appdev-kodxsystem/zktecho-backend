import { beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../src/db.js'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { api, bearer, login, makeUser, PASSWORD, resetDb, setupSuperadmin } from './helpers.js'

const execFileAsync = promisify(execFile)

beforeEach(resetDb)

describe('who can be created', () => {
  it('nobody can make an account without signing in, and there are no setup endpoints', async () => {
    expect((await api().post('/api/auth/setup').send({ name: 'Eve', email: 'eve@example.com', password: PASSWORD })).status).toBe(404)
    expect((await api().get('/api/auth/status')).status).toBe(404)
    expect((await api().post('/api/auth/register').send({ name: 'Eve', email: 'eve@example.com', password: PASSWORD, role: 'superadmin' })).status).toBe(404)
    expect((await api().post('/api/users').send({ name: 'Eve', email: 'eve@example.com', password: 'Temp1234', role: 'superadmin' })).status).toBe(401)
    expect((await api().post('/api/business/admins').send({ name: 'Eve', email: 'eve@example.com', password: 'Temp1234' })).status).toBe(401)
    expect((await pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n).toBe(0)
  })
  it('a business has exactly one owner, and every account belongs to a business', async () => {
    const boss = await setupSuperadmin()
    const insert = (email: string, role: string, org: number | null) =>
      pool.query('INSERT INTO users (email, name, password_hash, role, org_id) VALUES ($1, $1, $2, $3, $4)', [email, 'x', role, org])
    await expect(insert('second@example.com', 'superadmin', boss.user.orgId)).rejects.toThrow(/users_one_owner/)
    await expect(insert('a1@example.com', 'admin', null)).rejects.toThrow()
    await insert('a2@example.com', 'admin', boss.user.orgId)
    await insert('a3@example.com', 'admin', boss.user.orgId)
  })
  it('the owner can reset any password from the command line tool', async () => {
    await setupSuperadmin()
    const { stdout } = await execFileAsync('npx', ['tsx', 'src/scripts/resetPassword.ts', 'boss@example.com', 'Another123'], { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL } })
    expect(stdout).toContain('was changed')
    expect((await login('boss@example.com', 'Another123')).user.role).toBe('superadmin')
    expect((await api().post('/api/auth/login').send({ email: 'boss@example.com', password: PASSWORD })).status).toBe(401)
  })
})

describe('login and sessions', () => {
  it('signs in with the right password only', async () => {
    await setupSuperadmin()
    expect((await api().post('/api/auth/login').send({ email: 'boss@example.com', password: 'wrong-pass1' })).status).toBe(401)
    expect((await api().post('/api/auth/login').send({ email: 'nobody@example.com', password: PASSWORD })).status).toBe(401)
    const ok = await api().post('/api/auth/login').send({ email: 'BOSS@example.com', password: PASSWORD })
    expect(ok.status).toBe(200)
    expect(ok.body.accessToken).toBeTruthy()
    expect(JSON.stringify(ok.body)).not.toContain('password')
  })
  it('protects the API without a token', async () => {
    expect((await api().get('/api/data')).status).toBe(401)
    expect((await api().get('/api/data').set(bearer('garbage'))).status).toBe(401)
  })
  it('rotates refresh tokens and ends every session if an old one is replayed', async () => {
    const s = await setupSuperadmin()
    const r1 = await api().post('/api/auth/refresh').send({ refreshToken: s.refreshToken })
    expect(r1.status).toBe(200)
    expect((await api().get('/api/data').set(bearer(r1.body.accessToken))).status).toBe(200)
    // The first token was used up; replaying it is treated as theft.
    expect((await api().post('/api/auth/refresh').send({ refreshToken: s.refreshToken })).status).toBe(401)
    expect((await api().post('/api/auth/refresh').send({ refreshToken: r1.body.refreshToken })).status).toBe(401)
  })
  it('logout revokes the refresh token', async () => {
    const s = await setupSuperadmin()
    expect((await api().post('/api/auth/logout').send({ refreshToken: s.refreshToken })).status).toBe(204)
    expect((await api().post('/api/auth/refresh').send({ refreshToken: s.refreshToken })).status).toBe(401)
  })
  it('changes the password, ends other sessions, and needs the current password', async () => {
    const s = await setupSuperadmin()
    const bad = await api().post('/api/auth/change-password').set(bearer(s.accessToken)).send({ currentPassword: 'Nope12345', newPassword: 'Another123' })
    expect(bad.status).toBe(401)
    const ok = await api().post('/api/auth/change-password').set(bearer(s.accessToken)).send({ currentPassword: PASSWORD, newPassword: 'Another123' })
    expect(ok.status).toBe(200)
    expect((await api().post('/api/auth/refresh').send({ refreshToken: s.refreshToken })).status).toBe(401)
    expect((await api().post('/api/auth/login').send({ email: 'boss@example.com', password: PASSWORD })).status).toBe(401)
    expect((await api().post('/api/auth/login').send({ email: 'boss@example.com', password: 'Another123' })).status).toBe(200)
  })
})

describe('temporary passwords', () => {
  it('forces a new password before anything else works', async () => {
    const boss = await setupSuperadmin()
    await api().post('/api/business/admins').set(bearer(boss.accessToken)).send({ name: 'Sam', email: 'sam@example.com', password: 'Temp1234' }).expect(201)
    const first = await login('sam@example.com', 'Temp1234')
    expect(first.user).toMatchObject({ mustChangePassword: true })
    const blocked = await api().get('/api/data').set(bearer(first.accessToken))
    expect(blocked.status).toBe(403)
    expect(blocked.body.code).toBe('PASSWORD_CHANGE_REQUIRED')
    expect((await api().get('/api/auth/me').set(bearer(first.accessToken))).status).toBe(200)
    const changed = await api().post('/api/auth/change-password').set(bearer(first.accessToken)).send({ currentPassword: 'Temp1234', newPassword: PASSWORD })
    expect(changed.body.user.mustChangePassword).toBe(false)
    expect((await api().get('/api/data').set(bearer(changed.body.accessToken))).status).toBe(200)
  })
  it('a turned-off account loses access immediately', async () => {
    const boss = await setupSuperadmin()
    const sam = await makeUser(boss.accessToken, { name: 'Sam', email: 'sam@example.com', role: 'admin' })
    expect((await api().get('/api/data').set(bearer(sam.accessToken))).status).toBe(200)
    await api().patch(`/api/business/admins/${sam.user.id}`).set(bearer(boss.accessToken)).send({ active: false }).expect(200)
    expect((await api().get('/api/data').set(bearer(sam.accessToken))).status).toBe(401)
    expect((await api().post('/api/auth/login').send({ email: 'sam@example.com', password: PASSWORD })).status).toBe(401)
    expect((await api().post('/api/auth/refresh').send({ refreshToken: sam.refreshToken })).status).toBe(401)
  })
})

describe('plain error messages', () => {
  it('does not show field names or library wording', async () => {
    const s = await setupSuperadmin()
    const short = await api().post('/api/auth/change-password').set(bearer(s.accessToken)).send({ currentPassword: PASSWORD, newPassword: 'abc' })
    expect(short.status).toBe(400)
    expect(short.body.error).toBe('Use at least 8 characters.')
    const empty = await api().post('/api/auth/change-password').set(bearer(s.accessToken)).send({ currentPassword: '', newPassword: 'Another123' })
    expect(empty.body.error).toBe('The current password is too short or empty. Please fill it in.')
  })
})

describe('forgotten password by email', () => {
  it('mails a one-time link that sets a new password, and treats unknown addresses the same', async () => {
    const { outbox } = await import('../src/services/mail.js')
    outbox.length = 0
    await setupSuperadmin('boss@example.com')
    expect((await api().post('/api/auth/forgot-password').send({ email: 'nobody@example.com' })).body).toEqual({ ok: true })
    expect(outbox).toHaveLength(0)
    expect((await api().post('/api/auth/forgot-password').send({ email: 'boss@example.com' })).body).toEqual({ ok: true })
    expect(outbox).toHaveLength(1)
    const token = /token=([\w-]+)/.exec(outbox[0].text)![1]
    expect((await api().post('/api/auth/reset-password').send({ token, password: 'short' })).status).toBe(400)
    expect((await api().post('/api/auth/reset-password').send({ token, password: 'Brandnew1x' })).status).toBe(200)
    expect((await api().post('/api/auth/login').send({ email: 'boss@example.com', password: PASSWORD })).status).toBe(401)
    expect((await api().post('/api/auth/login').send({ email: 'boss@example.com', password: 'Brandnew1x' })).status).toBe(200)
    const again = await api().post('/api/auth/reset-password').send({ token, password: 'Another1xx' })
    expect(again.status).toBe(400)
    expect(again.body.error).toMatch(/not valid any more/)
  })
  it('refuses an expired link and signs out other devices on reset', async () => {
    const { outbox } = await import('../src/services/mail.js')
    outbox.length = 0
    const boss = await setupSuperadmin('boss@example.com')
    await api().post('/api/auth/forgot-password').send({ email: 'boss@example.com' })
    const token = /token=([\w-]+)/.exec(outbox[0].text)![1]
    await pool.query("UPDATE password_resets SET expires_at = now() - interval '1 minute'")
    expect((await api().post('/api/auth/reset-password').send({ token, password: 'Brandnew1x' })).status).toBe(400)
    await api().post('/api/auth/forgot-password').send({ email: 'boss@example.com' })
    const fresh = /token=([\w-]+)/.exec(outbox[1].text)![1]
    await api().post('/api/auth/reset-password').send({ token: fresh, password: 'Brandnew1x' }).expect(200)
    expect((await api().post('/api/auth/refresh').send({ refreshToken: boss.refreshToken })).status).toBe(401)
  })
})

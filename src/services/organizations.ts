import { pool, transaction, type Db } from '../db.js'
import { conflict, notFound } from '../lib/errors.js'
import { hashPassword } from '../lib/password.js'
import { ensureNameFree } from './settings.js'
import { revokeAllRefreshTokens } from './tokens.js'
import { userById, type UserRow } from './users.js'

export interface OrgSummary {
  id: number
  name: string
  logo: string | null
  theme: unknown
  employees: number
  admins: number
  createdAt: string
}

const summary = `SELECT o.id, o.name, o.logo, o.theme, o.created_at,
  (SELECT count(*) FROM employees e WHERE e.org_id = o.id AND e.removed_last_day IS NULL)::int AS employees,
  (SELECT count(*) FROM users u WHERE u.org_id = o.id AND u.role = 'admin')::int AS admins
  FROM organizations o`

const toSummary = (r: Record<string, unknown>): OrgSummary => ({
  id: r.id as number,
  name: r.name as string,
  logo: (r.logo as string | null) ?? null,
  theme: r.theme ?? null,
  employees: r.employees as number,
  admins: r.admins as number,
  createdAt: r.created_at as string,
})

export async function listOrganizations(db: Db = pool) {
  return (await db.query(`${summary} ORDER BY lower(o.name), o.id`)).rows.map(toSummary)
}

export async function organizationById(id: number, db: Db = pool) {
  const row = (await db.query(`${summary} WHERE o.id = $1`, [id])).rows[0]
  if (!row) throw notFound('That business does not exist.')
  return toSummary(row)
}

async function assertEmailFree(db: Db, email: string) {
  if ((await db.query('SELECT 1 FROM users WHERE lower(email) = $1', [email])).rows[0]) throw conflict('An account with this email already exists.')
}

export interface NewAdmin { name: string; email: string; password: string }

async function insertAdmin(db: Db, orgId: number, a: NewAdmin, mustChange = true, role: 'admin' | 'superadmin' = 'admin') {
  await assertEmailFree(db, a.email)
  const { rows } = await db.query(
    `INSERT INTO users (email, name, password_hash, role, org_id, must_change_password) VALUES ($1, $2, $3, $6, $4, $5) RETURNING id`,
    [a.email, a.name, await hashPassword(a.password), orgId, mustChange, role],
  )
  return rows[0].id as number
}

/** A new business together with its owner: both are made, or neither. The owner chose their own password. */
export async function createBusiness(name: string, owner: NewAdmin) {
  return transaction(async (db) => {
    await ensureNameFree(name, null, db)
    const { rows } = await db.query('INSERT INTO organizations (name) VALUES ($1) RETURNING id', [name])
    const userId = await insertAdmin(db, rows[0].id, owner, false, 'superadmin')
    await db.query('INSERT INTO business_owners (org_id, user_id) VALUES ($1, $2)', [rows[0].id, userId])
    return rows[0].id as number
  })
}

/** The businesses this owner has, for the switcher. */
export async function businessesOf(userId: number, db: Db = pool) {
  const { rows } = await db.query(
    `SELECT o.id, o.name FROM business_owners b JOIN organizations o ON o.id = b.org_id WHERE b.user_id = $1 ORDER BY lower(o.name), o.id`,
    [userId],
  )
  return rows as { id: number; name: string }[]
}

/** An existing owner starts another business. */
export async function addBusinessFor(userId: number, name: string) {
  return transaction(async (db) => {
    await ensureNameFree(name, null, db)
    const { rows } = await db.query('INSERT INTO organizations (name) VALUES ($1) RETURNING id', [name])
    await db.query('INSERT INTO business_owners (org_id, user_id) VALUES ($1, $2)', [rows[0].id, userId])
    return rows[0].id as number
  })
}

/**
 * The owner closes one of their businesses. If it was the one they land in by default, another of theirs takes
 * its place; with no other, the account goes with it.
 */
export async function deleteBusinessOf(userId: number, orgId: number) {
  await transaction(async (db) => {
    const other = (await businessesOf(userId, db)).find((b) => b.id !== orgId)
    if (other) await db.query('UPDATE users SET org_id = $2 WHERE id = $1 AND org_id = $3', [userId, other.id, orgId])
    await organizationById(orgId, db)
    await db.query('DELETE FROM organizations WHERE id = $1', [orgId])
  })
}

export const deleteOrganization = async (id: number) => {
  await organizationById(id)
  await pool.query('DELETE FROM organizations WHERE id = $1', [id]) // takes its people, records and accounts with it
}

export async function listAdmins(orgId: number) {
  return (await pool.query<UserRow>(
    `SELECT u.id, u.email, u.name, u.role, u.employee_id, u.org_id, o.name AS org_name, u.active, u.must_change_password, u.last_login_at, u.created_at
     FROM users u JOIN organizations o ON o.id = u.org_id WHERE u.org_id = $1 AND u.role = 'admin' ORDER BY lower(u.name), u.id`,
    [orgId],
  )).rows
}

export async function addAdmin(orgId: number, a: NewAdmin) {
  await organizationById(orgId)
  return transaction(async (db) => insertAdmin(db, orgId, a))
}

async function adminOf(orgId: number, id: number) {
  const u = await userById(id)
  if (!u || u.role !== 'admin' || u.org_id !== orgId) throw notFound('That admin does not exist.')
  return u
}

export async function setAdmin(orgId: number, id: number, change: { name?: string; active?: boolean }) {
  const u = await adminOf(orgId, id)
  await transaction(async (db) => {
    await db.query('UPDATE users SET name = $1, active = $2 WHERE id = $3', [change.name ?? u.name, change.active ?? u.active, id])
    if (change.active === false) await revokeAllRefreshTokens(id, db)
  })
  return (await userById(id))!
}

export async function removeAdmin(orgId: number, id: number) {
  await adminOf(orgId, id)
  await pool.query('DELETE FROM users WHERE id = $1', [id])
}

export async function resetAdminPassword(orgId: number, id: number, password: string) {
  await adminOf(orgId, id)
  await pool.query('UPDATE users SET password_hash = $1, must_change_password = TRUE WHERE id = $2', [await hashPassword(password), id])
  await revokeAllRefreshTokens(id)
}

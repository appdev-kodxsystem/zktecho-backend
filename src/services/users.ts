import { pool, type Db } from '../db.js'
import type { Role } from '../types.js'

export interface UserRow {
  id: number
  email: string
  name: string
  role: Role
  employee_id: string | null
  org_id: number | null
  org_name: string | null
  active: boolean
  must_change_password: boolean
  last_login_at: string | null
  created_at: string
}

const select = `SELECT u.id, u.email, u.name, u.role, u.employee_id, u.org_id, o.name AS org_name, u.active,
  u.must_change_password, u.last_login_at, u.created_at FROM users u LEFT JOIN organizations o ON o.id = u.org_id`

export async function userById(id: number, db: Db = pool) {
  return (await db.query<UserRow>(`${select} WHERE u.id = $1`, [id])).rows[0] ?? null
}

/** Accounts of the given roles inside one business. */
export async function listUsers(orgId: number, roles: Role[], db: Db = pool) {
  return (await db.query<UserRow>(`${select} WHERE u.org_id = $1 AND u.role = ANY($2) ORDER BY lower(u.name), u.id`, [orgId, roles])).rows
}

export const publicUser = (u: UserRow) => ({
  id: u.id,
  email: u.email,
  name: u.name,
  role: u.role,
  employeeId: u.employee_id,
  orgId: u.org_id,
  orgName: u.org_name,
  active: u.active,
  mustChangePassword: u.must_change_password,
  lastLoginAt: u.last_login_at,
  createdAt: u.created_at,
})

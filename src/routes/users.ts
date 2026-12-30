import { Router } from 'express'
import { z } from 'zod'
import { pool, transaction } from '../db.js'
import { badRequest, conflict, forbidden, notFound } from '../lib/errors.js'
import { emailRule, hashPassword, passwordRule } from '../lib/password.js'
import { me, orgOf, staffOnly } from '../middleware/auth.js'
import { revokeAllRefreshTokens } from '../services/tokens.js'
import { listUsers, publicUser, userById } from '../services/users.js'
import type { Role } from '../types.js'

export const users = Router()
users.use(staffOnly)

/** Inside a business, managers look after the employee logins. Admins are added by the owner (see /business/admins). */
const manageable: Role[] = ['employee']

const idOf = (v: string | string[]) => {
  const id = Number(v)
  if (!Number.isInteger(id) || id < 1) throw notFound('That account does not exist.')
  return id
}

users.get('/', async (req, res) => {
  res.json({ users: (await listUsers(orgOf(req), manageable)).map(publicUser) })
})

const createBody = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(60),
  email: emailRule,
  password: passwordRule,
  role: z.enum(['employee', 'admin', 'superadmin']),
  employeeId: z.string().trim().min(1).max(24).nullish(),
})

users.post('/', async (req, res) => {
  const body = createBody.parse(req.body)
  const orgId = orgOf(req)
  if (body.role === 'superadmin') throw forbidden('There is only one owner. They start the business.')
  if (body.role === 'admin') throw forbidden('Admins are added by the owner, under Admins.')
  if (body.role === 'employee' && !body.employeeId) throw badRequest('Choose which employee this account is for.')
  if (body.role !== 'employee' && body.employeeId) throw badRequest('Only employee accounts are linked to an employee.')
  const created = await transaction(async (db) => {
    if (body.employeeId) {
      const emp = await db.query('SELECT name FROM employees WHERE org_id = $1 AND id = $2', [orgId, body.employeeId])
      if (!emp.rows[0]) throw badRequest('That employee does not exist.')
      const taken = await db.query('SELECT 1 FROM users WHERE org_id = $1 AND employee_id = $2', [orgId, body.employeeId])
      if (taken.rows[0]) throw conflict('That employee already has an account.')
    }
    const dup = await db.query('SELECT 1 FROM users WHERE lower(email) = $1', [body.email])
    if (dup.rows[0]) throw conflict('An account with this email already exists.')
    const { rows } = await db.query(
      `INSERT INTO users (email, name, password_hash, role, employee_id, org_id, must_change_password)
       VALUES ($1, $2, $3, $4, $5, $6, TRUE) RETURNING id`,
      [body.email, body.name, await hashPassword(body.password), body.role, body.employeeId ?? null, orgId],
    )
    return rows[0].id as number
  })
  res.status(201).json({ user: publicUser((await userById(created))!) })
})

const patchBody = z.object({ name: z.string().trim().min(1).max(60).optional(), active: z.boolean().optional() })

users.patch('/:id', async (req, res) => {
  const id = idOf(req.params.id)
  const body = patchBody.parse(req.body)
  const target = await userById(id)
  if (!target || !manageable.includes(target.role) || target.org_id !== orgOf(req)) throw notFound('That account does not exist.')
  await transaction(async (db) => {
    await db.query('UPDATE users SET name = $1, active = $2 WHERE id = $3', [body.name ?? target.name, body.active ?? target.active, id])
    if (body.active === false) await revokeAllRefreshTokens(id, db)
  })
  res.json({ user: publicUser((await userById(id))!) })
})

/** Deletes an employee's login. Employee records and attendance are not touched. */
users.delete('/:id', async (req, res) => {
  const id = idOf(req.params.id)
  const target = await userById(id)
  if (!target || !manageable.includes(target.role) || target.org_id !== orgOf(req)) throw notFound('That account does not exist.')
  await pool.query('DELETE FROM users WHERE id = $1', [id])
  res.status(204).end()
})

const resetBody = z.object({ password: passwordRule })

/** Sets a temporary password. The person must pick their own at the next sign-in. */
users.post('/:id/reset-password', async (req, res) => {
  const id = idOf(req.params.id)
  const { password } = resetBody.parse(req.body)
  const target = await userById(id)
  if (!target || !manageable.includes(target.role) || target.org_id !== orgOf(req)) throw notFound('That account does not exist.')
  await pool.query('UPDATE users SET password_hash = $1, must_change_password = TRUE WHERE id = $2', [await hashPassword(password), id])
  await revokeAllRefreshTokens(id)
  res.status(204).end()
})

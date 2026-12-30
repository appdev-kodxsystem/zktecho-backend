import type { NextFunction, Request, Response } from 'express'
import { pool } from '../db.js'
import { forbidden, HttpError, notFound, unauthorized } from '../lib/errors.js'
import { readAccessToken } from '../services/tokens.js'
import type { AuthUser, Role } from '../types.js'

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser
      /** The business this request is about (see `withOrg`). */
      orgId?: number | null
    }
  }
}

/** Reads the bearer token and loads the user, so a turned-off or demoted account loses access at once. */
export function authenticate(options: { allowPasswordChange?: boolean } = {}) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization ?? ''
    const token = header.startsWith('Bearer ') ? header.slice(7) : ''
    const id = token ? readAccessToken(token) : null
    if (id === null) throw unauthorized()
    const { rows } = await pool.query(
      'SELECT id, email, name, role, employee_id, org_id, active, must_change_password FROM users WHERE id = $1',
      [id],
    )
    const u = rows[0]
    if (!u || !u.active) throw unauthorized('This account is turned off.')
    if (u.must_change_password && !options.allowPasswordChange)
      throw new HttpError(403, 'Choose a new password before continuing.', 'PASSWORD_CHANGE_REQUIRED')
    req.user = {
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      employeeId: u.employee_id,
      mustChangePassword: u.must_change_password,
      orgId: u.org_id,
    }
    next()
  }
}

export const requireRole =
  (...roles: Role[]) =>
  (req: Request, _res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) throw forbidden()
    next()
  }

/** Managers: admin and owner (super admin). */
export const staffOnly = requireRole('admin', 'superadmin')

export const me = (req: Request) => req.user!

/**
 * Everyone works in one business. An owner can have several and picks one with the `X-Org-Id` header (without it,
 * the one they land in); anyone else only ever sees their own.
 */
export async function withOrg(req: Request, _res: Response, next: NextFunction) {
  const user = req.user!
  if (user.orgId === null) throw forbidden()
  const asked = req.headers['x-org-id']
  if (user.role !== 'superadmin' || asked === undefined) {
    req.orgId = user.orgId
    return next()
  }
  const id = Number(asked)
  const mine = Number.isInteger(id) && id > 0 ? await pool.query('SELECT 1 FROM business_owners WHERE org_id = $1 AND user_id = $2', [id, user.id]) : null
  if (!mine?.rows[0]) throw notFound('That business does not exist.')
  req.orgId = id
  next()
}

/** The business of this request. */
export function orgOf(req: Request): number {
  if (req.orgId === null || req.orgId === undefined) throw forbidden()
  return req.orgId
}

import { Router } from 'express'
import { rateLimit } from 'express-rate-limit'
import { z } from 'zod'
import { config } from '../config.js'
import { pool } from '../db.js'
import { badRequest, unauthorized } from '../lib/errors.js'
import { checkPassword, dummyHash, hashPassword, passwordRule } from '../lib/password.js'
import { authenticate, me } from '../middleware/auth.js'
import { issueRefreshToken, revokeAllRefreshTokens, revokeRefreshToken, rotateRefreshToken, signAccessToken } from '../services/tokens.js'
import { createBusiness } from '../services/organizations.js'
import { publicUser, userById } from '../services/users.js'
import { emailRule } from '../lib/password.js'

export const auth = Router()

const limiter = (limit: number) =>
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    skip: () => !config.rateLimit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many attempts. Wait a few minutes and try again.' },
  })

async function session(userId: number) {
  const user = await userById(userId)
  return {
    accessToken: signAccessToken(userId),
    refreshToken: await issueRefreshToken(userId),
    user: publicUser(user!),
  }
}

const loginBody = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().min(1).max(128) })

auth.post('/login', limiter(10), async (req, res) => {
  const { email, password } = loginBody.parse(req.body)
  const { rows } = await pool.query('SELECT id, password_hash, active FROM users WHERE lower(email) = $1', [email])
  const user = rows[0]
  const ok = await checkPassword(password, user?.password_hash ?? dummyHash)
  if (!user || !ok) throw unauthorized('Incorrect email or password.')
  if (!user.active) throw unauthorized('This account is turned off. Ask your manager.')
  await pool.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id])
  res.json(await session(user.id))
})

const signupBody = z.object({
  businessName: z.string().trim().min(1, 'Enter your business name.').max(80),
  name: z.string().trim().min(1, 'Enter your name.').max(60),
  email: emailRule,
  password: passwordRule,
})

/** Anyone can start a business. They become its owner (super admin), with the password they chose. */
auth.post('/signup', limiter(5), async (req, res) => {
  const body = signupBody.parse(req.body)
  await createBusiness(body.businessName, { name: body.name, email: body.email, password: body.password })
  const { rows } = await pool.query('SELECT id FROM users WHERE lower(email) = $1', [body.email])
  res.status(201).json(await session(rows[0].id))
})

const refreshBody = z.object({ refreshToken: z.string().min(10).max(200) })

auth.post('/refresh', limiter(120), async (req, res) => {
  const { refreshToken } = refreshBody.parse(req.body)
  const rotated = await rotateRefreshToken(refreshToken)
  const user = await userById(rotated.userId)
  if (!user || !user.active) throw unauthorized('This account is turned off.')
  res.json({ accessToken: signAccessToken(user.id), refreshToken: rotated.refreshToken, user: publicUser(user) })
})

auth.post('/logout', async (req, res) => {
  const parsed = refreshBody.safeParse(req.body)
  if (parsed.success) await revokeRefreshToken(parsed.data.refreshToken)
  res.status(204).end()
})

auth.get('/me', authenticate({ allowPasswordChange: true }), async (req, res) => {
  res.json({ user: publicUser((await userById(me(req).id))!) })
})

const changeBody = z.object({ currentPassword: z.string().min(1).max(128), newPassword: passwordRule })

auth.post('/change-password', limiter(10), authenticate({ allowPasswordChange: true }), async (req, res) => {
  const { currentPassword, newPassword } = changeBody.parse(req.body)
  if (currentPassword === newPassword) throw badRequest('Choose a password you have not used just now.')
  const { rows } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [me(req).id])
  if (!(await checkPassword(currentPassword, rows[0].password_hash))) throw unauthorized('Your current password is not right.')
  await pool.query('UPDATE users SET password_hash = $1, must_change_password = FALSE WHERE id = $2', [
    await hashPassword(newPassword),
    me(req).id,
  ])
  await revokeAllRefreshTokens(me(req).id) // every other device signs in again
  res.json(await session(me(req).id))
})

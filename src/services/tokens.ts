import { createHash, randomBytes } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { config } from '../config.js'
import { pool, transaction, type Db } from '../db.js'
import { unauthorized } from '../lib/errors.js'

const sha = (s: string) => createHash('sha256').update(s).digest('hex')

export function signAccessToken(userId: number) {
  return jwt.sign({}, config.jwtSecret, { subject: String(userId), expiresIn: `${config.accessTokenMinutes}m`, algorithm: 'HS256' })
}

/** The user id inside a valid access token, or null. */
export function readAccessToken(token: string): number | null {
  try {
    const payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] })
    const id = Number(typeof payload === 'object' ? payload.sub : NaN)
    return Number.isInteger(id) ? id : null
  } catch {
    return null
  }
}

export async function issueRefreshToken(userId: number, db: Db = pool) {
  const token = randomBytes(48).toString('base64url')
  await db.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, now() + ($3 || ' days')::interval)`,
    [userId, sha(token), String(config.refreshTokenDays)],
  )
  return token
}

/**
 * Swaps a refresh token for a new one. Each token works once. If one that was already used shows up
 * again, someone may have copied it, so every session of that user is ended.
 */
export async function rotateRefreshToken(token: string) {
  const hash = sha(token)
  const outcome = await transaction(async (db) => {
    const { rows } = await db.query(
      'SELECT id, user_id, revoked_at, expires_at < now() AS expired FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE',
      [hash],
    )
    const row = rows[0]
    if (!row) return { userId: null as number | null }
    if (row.revoked_at) {
      await db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [row.user_id])
      return { userId: null }
    }
    if (row.expired) return { userId: null }
    await db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE id = $1', [row.id])
    return { userId: row.user_id as number, next: await issueRefreshToken(row.user_id, db) }
  })
  if (outcome.userId === null) throw unauthorized('Your session ended. Sign in again.')
  return { userId: outcome.userId, refreshToken: outcome.next! }
}

export const revokeRefreshToken = (token: string) =>
  pool.query('UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1 AND revoked_at IS NULL', [sha(token)])

export const revokeAllRefreshTokens = (userId: number, db: Db = pool) =>
  db.query('UPDATE refresh_tokens SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [userId])

/** Clears out tokens that can no longer be used. */
export const purgeOldTokens = () =>
  pool.query(`DELETE FROM refresh_tokens WHERE expires_at < now() - interval '1 day' OR revoked_at < now() - interval '30 days'`)

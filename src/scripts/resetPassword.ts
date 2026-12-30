import { z } from 'zod'
import { pool } from '../db.js'
import { emailRule, hashPassword, passwordRule } from '../lib/password.js'
import { migrate } from '../migrate.js'

// For an owner who forgot their password and has nobody above them to reset it (works for any account).
//   npm run reset-password -- you@example.com 'NewPassword1'
const [email, password] = process.argv.slice(2)
try {
  await migrate()
  const hash = await hashPassword(passwordRule.parse(password))
  const { rowCount } = await pool.query(
    'UPDATE users SET password_hash = $2, active = TRUE, must_change_password = FALSE WHERE lower(email) = $1',
    [emailRule.parse(email), hash],
  )
  if (!rowCount) throw new Error('There is no account with that email.')
  await pool.query('UPDATE refresh_tokens SET revoked_at = now() WHERE revoked_at IS NULL AND user_id IN (SELECT id FROM users WHERE lower(email) = $1)', [email.toLowerCase()])
  console.log(`The password for ${email} was changed. Sign in with the new one.`)
} catch (e) {
  console.error(e instanceof z.ZodError ? e.issues.map((i) => i.message).join('\n') : e instanceof Error ? e.message : e)
  console.error("\nUsage: npm run reset-password -- you@example.com 'NewPassword1'")
  process.exitCode = 1
} finally {
  await pool.end()
}

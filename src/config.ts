import 'dotenv/config'

const env = process.env

export const config = {
  port: Number(env.PORT ?? 4000),
  databaseUrl: env.DATABASE_URL ?? 'postgres://localhost:5432/zkteco_attendance',
  jwtSecret: env.JWT_SECRET ?? '',
  frontendOrigins: (env.FRONTEND_ORIGIN ?? 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean),
  timezone: env.APP_TIMEZONE ?? 'Asia/Karachi',
  deviceSyncMinutes: Number(env.DEVICE_SYNC_MINUTES ?? 5),
  trustProxy: env.TRUST_PROXY === 'true',
  bcryptCost: Number(env.BCRYPT_COST ?? 12),
  accessTokenMinutes: 15,
  refreshTokenDays: 7,
  /** Turned off in tests. */
  rateLimit: env.RATE_LIMIT !== 'off',
  isProduction: env.NODE_ENV === 'production',
  /** Where the website lives, for links in emails. Defaults to the first FRONTEND_ORIGIN. */
  appUrl: (env.APP_URL ?? (env.FRONTEND_ORIGIN ?? 'http://localhost:5173').split(',')[0]).trim().replace(/\/+$/, ''),
  /** Email sending (any SMTP server, e.g. Gmail with an app password). Without it, reset links are only written to the server log. */
  smtp: env.SMTP_HOST
    ? { host: env.SMTP_HOST, port: Number(env.SMTP_PORT ?? 587), user: env.SMTP_USER ?? '', pass: env.SMTP_PASS ?? '' }
    : null,
  mailFrom: env.MAIL_FROM ?? env.SMTP_USER ?? 'no-reply@localhost',
  resetLinkMinutes: 60,
}

/** Punch times and "today" are read in the restaurant's zone, whatever zone the server runs in. */
process.env.TZ = config.timezone

export function assertConfig() {
  if (config.isProduction) {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL must be set in production. See DEPLOY.md.')
    if (!process.env.FRONTEND_ORIGIN) throw new Error('FRONTEND_ORIGIN must be set in production: the address of the website, e.g. https://your-app.vercel.app')
    if (config.frontendOrigins.includes('*')) throw new Error('FRONTEND_ORIGIN cannot be "*". List the website address.')
    // Behind a host's proxy every visitor looks like one address, so the login limit would lock everyone out together.
    if (!config.trustProxy) console.warn('TRUST_PROXY is not "true". Behind Render, Railway or nginx set it, or sign-in limits will count everyone as one person.')
  }
  if (config.jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be set to at least 32 characters. See .env.example.')
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: config.timezone })
  } catch {
    throw new Error(`APP_TIMEZONE "${config.timezone}" is not a valid time zone.`)
  }
}

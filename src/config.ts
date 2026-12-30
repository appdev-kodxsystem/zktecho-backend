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
}

/** Punch times and "today" are read in the restaurant's zone, whatever zone the server runs in. */
process.env.TZ = config.timezone

export function assertConfig() {
  if (config.jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be set to at least 32 characters. See .env.example.')
  }
  try {
    new Intl.DateTimeFormat('en', { timeZone: config.timezone })
  } catch {
    throw new Error(`APP_TIMEZONE "${config.timezone}" is not a valid time zone.`)
  }
}

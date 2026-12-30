import { z } from 'zod'
import { pool, type Db } from '../db.js'
import { conflict, notFound } from '../lib/errors.js'
import { DAY } from '../lib/time.js'
import type { Settings, Shift, ShiftId, Theme } from '../types.js'

export const defaultTheme: Theme = { brand: '#12372d', accent: '#126b52', morning: '#1b8a6b', evening: '#6a4ce2' }

export const defaultSettings: Settings = {
  restaurant: 'Your Restaurant',
  logo: null,
  theme: defaultTheme,
  shifts: {
    morning: { id: 'morning', name: 'Morning', start: 9 * 60, end: 17 * 60 },
    evening: { id: 'evening', name: 'Evening', start: 17 * 60, end: 1 * 60 },
  },
  graceMinutes: 15,
  dayBasis: 'calendar',
  lateRule: 'minute',
  lateFixedAmount: 200,
  lateCount: 3,
  lateCountDays: 0.5,
  deviceIp: '',
  devicePort: '4370',
}

/** When each shift may start, in minutes after midnight. Both ends are allowed. */
const START_RANGE: Record<ShiftId, [number, number]> = {
  morning: [4 * 60, 12 * 60 - 5],
  evening: [12 * 60, 24 * 60 - 5],
}
const MIN_LENGTH = 4 * 60
const MAX_LENGTH = 12 * 60
const clock = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
export const shiftEnd = (s: Shift) => (s.end <= s.start ? s.end + DAY : s.end)
export const shiftLength = (s: Shift) => shiftEnd(s) - s.start

const minute = z.number().int().min(0).max(DAY - 1)

const shiftSchema = (id: ShiftId) =>
  z
    .object({ id: z.literal(id), name: z.string().trim().min(1).max(30), start: minute, end: minute })
    .superRefine((s, ctx) => {
      const [lo, hi] = START_RANGE[id]
      if (s.start < lo || s.start > hi)
        ctx.addIssue({ code: 'custom', message: `${s.name} must start between ${clock(lo)} and ${clock(hi)}.` })
      const length = shiftLength(s)
      if (length < MIN_LENGTH || length > MAX_LENGTH)
        ctx.addIssue({ code: 'custom', message: `${s.name} must be ${MIN_LENGTH / 60} to ${MAX_LENGTH / 60} hours long.` })
    })

export const settingsSchema = z.object({
  /** Renames the business. Logo and colours are changed through the branding endpoint. */
  restaurant: z.string().trim().min(1, 'Enter the business name.').max(80).optional(),
  shifts: z.object({ morning: shiftSchema('morning'), evening: shiftSchema('evening') }),
  graceMinutes: z.number().int().min(0).max(120),
  dayBasis: z.enum(['calendar', 'thirty']),
  lateRule: z.enum(['minute', 'fixed', 'count']),
  lateFixedAmount: z.number().int().min(0).max(10_000_000),
  lateCount: z.number().int().min(1).max(31),
  lateCountDays: z.union([z.literal(0.5), z.literal(1)]),
  deviceIp: z
    .string()
    .trim()
    .max(253)
    .regex(/^$|^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/, 'Enter an IP address or host name, or leave it empty.'),
  devicePort: z
    .string()
    .trim()
    .regex(/^\d{1,5}$/, 'The port is a number.')
    .refine((p) => Number(p) >= 1 && Number(p) <= 65535, 'The port must be between 1 and 65535.'),
})

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Colours look like #12372d.')
const LOGO = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/

/** The look of a business: name, logo and colours. */
export const brandingSchema = z.object({
  name: z.string().trim().min(1, 'Enter the business name.').max(80),
  logo: z
    .string()
    .max(300_000, 'That logo is too large.')
    .regex(LOGO, 'The logo must be a PNG, JPG, WebP or SVG picture.')
    .nullable(),
  theme: z.object({ brand: hex, accent: hex, morning: hex, evening: hex }),
})
export type Branding = z.infer<typeof brandingSchema>

/** The settings of one business, with its name, logo and colours filled in from the organization. */
/** Two businesses cannot share a name, so the owner can tell them apart. */
export async function ensureNameFree(name: string, exceptId: number | null, db: Db = pool) {
  const { rows } = await db.query('SELECT 1 FROM organizations WHERE lower(name) = lower($1) AND ($2::int IS NULL OR id <> $2)', [name.trim(), exceptId])
  if (rows[0]) throw conflict('There is already a business with that name. Choose a different name.')
}

export async function getSettings(orgId: number, db: Db = pool): Promise<Settings> {
  const org = (await db.query<{ name: string; logo: string | null; theme: Partial<Theme> | null }>('SELECT name, logo, theme FROM organizations WHERE id = $1', [orgId])).rows[0]
  if (!org) throw notFound('That business does not exist.')
  const { rows } = await db.query('SELECT data FROM settings WHERE org_id = $1', [orgId])
  // Fill anything added in a later version with its default.
  return { ...defaultSettings, ...(rows[0]?.data ?? {}), restaurant: org.name, logo: org.logo, theme: { ...defaultTheme, ...(org.theme ?? {}) } }
}

/** Saves the pay rules and machine address. The name, logo and colours live on the organization. */
export async function saveSettings(orgId: number, settings: Settings, db: Db = pool) {
  const { restaurant, logo: _logo, theme: _theme, ...data } = settings
  await db.query(
    `INSERT INTO settings (org_id, data) VALUES ($1, $2)
     ON CONFLICT (org_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`,
    [orgId, data],
  )
  if (restaurant) await ensureNameFree(restaurant, orgId, db)
  if (restaurant) await db.query('UPDATE organizations SET name = $2 WHERE id = $1', [orgId, restaurant])
}

export async function saveBranding(orgId: number, b: Branding, db: Db = pool) {
  await ensureNameFree(b.name, orgId, db)
  await db.query('UPDATE organizations SET name = $2, logo = $3, theme = $4 WHERE id = $1', [orgId, b.name, b.logo, b.theme])
}

/** The machine's address is only for people who manage it. */
export const withoutDevice = (s: Settings): Settings => ({ ...s, deviceIp: '', devicePort: '' })

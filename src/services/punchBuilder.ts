import { addDays, DAY } from '../lib/time.js'

/** Scans closer together than this are one visit: the second is a double tap, not a check-out. */
export const MIN_VISIT = 60
/** How long after an overnight shift ends a scan still counts as its check-out. */
export const SPILL = 120

export interface Scan {
  /** The calendar day of the scan, YYYY-MM-DD. */
  date: string
  /** Minutes after midnight of that day. */
  minutes: number
}

export interface DayPunch {
  date: string
  in: number
  out: number | null
}

/**
 * Turns one person's raw scans into working days: the first scan is the check-in and the last is the
 * check-out. A scan after midnight belongs to the day before when that day's shift ran past midnight,
 * and is stored as minutes above 1440, as the screens expect.
 *
 * `overnightEnd(date)` gives the end of that day's shift in minutes after that day's midnight (1500 for 1:00 AM
 * the next day), or null when the shift ends the same day.
 */
export function derivePunches(scans: Scan[], overnightEnd: (date: string) => number | null): DayPunch[] {
  const days = new Map<string, number[]>()
  for (const s of scans) {
    const prev = addDays(s.date, -1)
    const end = overnightEnd(prev)
    const spills = end !== null && s.minutes + DAY <= end + SPILL
    const date = spills ? prev : s.date
    const minutes = spills ? s.minutes + DAY : s.minutes
    days.set(date, [...(days.get(date) ?? []), minutes])
  }
  return [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => {
      const sorted = [...new Set(list)].sort((a, b) => a - b)
      const first = sorted[0]
      const last = sorted[sorted.length - 1]
      return { date, in: first, out: last - first >= MIN_VISIT ? last : null }
    })
}

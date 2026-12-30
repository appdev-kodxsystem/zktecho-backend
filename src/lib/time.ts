export const DAY = 1440

const pad = (n: number) => String(n).padStart(2, '0')
const isoOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`

/** Today and the minute of the day, in the restaurant's zone (the process runs with TZ set to it). */
export function nowLocal(at = new Date()) {
  return { date: isoOf(at), minutes: at.getHours() * 60 + at.getMinutes() }
}

/** "2026-05-04" -> a Date at noon, which avoids daylight-saving edges when stepping by day. */
const toDate = (date: string) => new Date(`${date}T12:00:00`)

export function addDays(date: string, n: number) {
  const d = toDate(date)
  d.setDate(d.getDate() + n)
  return isoOf(d)
}

export function addMonths(month: string, n: number) {
  const d = toDate(`${month}-01`)
  d.setMonth(d.getMonth() + n)
  return isoOf(d).slice(0, 7)
}

export const monthOf = (date: string) => date.slice(0, 7)

export function isRealDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
  const d = toDate(date)
  return !Number.isNaN(d.getTime()) && isoOf(d) === date
}

/** Splits "2026-05-04 09:03:12" (or an ISO string) into the date and minutes after midnight. */
export function splitLocal(text: string) {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/.exec(text)
  if (!m) throw new Error(`Bad timestamp: ${text}`)
  return { date: m[1], minutes: Number(m[2]) * 60 + Number(m[3]) }
}

/** A JavaScript date, read as the restaurant's wall clock, as "YYYY-MM-DD HH:MM:SS". */
export function wallClock(d: Date) {
  return `${isoOf(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

import { pool } from '../db.js'
import { addDays, nowLocal } from '../lib/time.js'
import { ingestLogs, type RawLog } from '../services/device.js'

// name, job, shift, salary, weekly off, how often late (0 to 1)
export const staff: [string, string, 'morning' | 'evening', number, number, number][] = [
  ['Imran Qureshi', 'Head chef', 'morning', 95000, 1, 0.05],
  ['Bilal Ahmed', 'Line cook', 'morning', 52000, 2, 0.35],
  ['Sana Tariq', 'Cashier', 'morning', 45000, 0, 0.08],
  ['Usman Ghani', 'Waiter', 'morning', 38000, 2, 0.22],
  ['Kashif Mehmood', 'Waiter', 'morning', 38000, 4, 0.12],
  ['Nadia Aslam', 'Floor manager', 'morning', 70000, 5, 0.03],
  ['Faisal Iqbal', 'Sous chef', 'evening', 78000, 1, 0.06],
  ['Hamza Yousaf', 'Line cook', 'evening', 52000, 2, 0.18],
  ['Ayesha Siddiqui', 'Cashier', 'evening', 46000, 1, 0.04],
  ['Danish Raza', 'Waiter', 'evening', 38000, 4, 0.4],
  ['Zubair Khan', 'Waiter', 'evening', 38000, 2, 0.16],
  ['Shahid Anwar', 'Grill chef', 'evening', 65000, 6, 0.09],
]

/**
 * Gives one business a restaurant's worth of demo people and two months of machine scans (pushed through the same
 * code that reads the real machine), plus two people who just enrolled and have no details yet.
 */
export async function fillWithDemoData(org: number) {
  const start = { morning: 9 * 60, evening: 17 * 60 }
  const now = nowLocal()
  const first = addDays(now.date, -60)
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = (date: string, minutes: number) => {
    const day = minutes >= 1440 ? addDays(date, 1) : date
    const m = minutes % 1440
    return `${day} ${pad(Math.floor(m / 60))}:${pad(m % 60)}:${pad(Math.floor(Math.random() * 60))}`
  }

  const logs: RawLog[] = []
  for (const [i, [name, job, shift, salary, off, lateness]] of staff.entries()) {
    const id = String(i + 1)
    await pool.query('INSERT INTO employees (org_id, id, name, job, salary, joined) VALUES ($1, $2, $3, $4, $5, $6)', [org, id, name, job, salary, addDays(first, -30)])
    await pool.query('INSERT INTO schedules (org_id, employee_id, from_date, shift, weekly_off) VALUES ($1, $2, $3, $4, $5)', [org, id, addDays(first, -30), shift, off])
    for (let date = first; date <= now.date; date = addDays(date, 1)) {
      if (new Date(`${date}T12:00:00`).getDay() === off || Math.random() < 0.03) continue
      const arrive = start[shift] + (Math.random() < lateness ? 17 + Math.floor(Math.random() ** 2 * 60) : Math.floor(Math.random() * 26) - 16)
      const leave = start[shift] + 480 + Math.floor(Math.random() * 22)
      if (date === now.date && arrive > now.minutes) continue
      logs.push({ userId: id, at: stamp(date, arrive) })
      if (date !== now.date || leave <= now.minutes) logs.push({ userId: id, at: stamp(date, leave) })
    }
  }
  // Two people who just enrolled on the machine and have no details yet.
  logs.push({ userId: '13', at: stamp(now.date, Math.max(1, now.minutes - 120)) })

  return ingestLogs(org, logs)
}

// Runs on a PC in the shop (the PC must be on the same network as the ZKTeco machine and stay switched on).
// Every few minutes it reads the machine and sends scans it has not sent yet to the cloud API.
//   node bridge.mjs          keep running
//   node bridge.mjs --once   one round, then stop (for testing)
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)

// A tiny .env reader, so nothing else has to be installed.
const envFile = join(here, '.env')
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/)
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) process.env[m[1]] = m[2]
  }
}

const MACHINE_IP = process.env.MACHINE_IP
/** For trying the bridge without a machine: a JSON file like [{"userId":"1","at":"2026-05-04 09:00:00"}]. */
const MACHINE_FILE = process.env.MACHINE_FILE
const MACHINE_PORT = Number(process.env.MACHINE_PORT || 4370)
const API_URL = (process.env.API_URL || '').replace(/\/+$/, '')
const KEY = process.env.DEVICE_KEY
const EVERY = Math.max(1, Number(process.env.INTERVAL_MINUTES || 5)) * 60_000
const BATCH = 5000
const STATE = join(here, '.bridge-state.json')

for (const [name, value] of Object.entries({ MACHINE_IP: MACHINE_IP || MACHINE_FILE, API_URL, DEVICE_KEY: KEY })) {
  if (!value) {
    console.error(`${name} is missing. Copy .env.example to .env and fill it in.`)
    process.exit(1)
  }
}

const pad = (n) => String(n).padStart(2, '0')
/** The machine's clock as the shop sees it: "2026-05-04 09:03:00". */
const wallClock = (d) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
const log = (msg) => console.log(`${wallClock(new Date())}  ${msg}`)

const loadState = () => {
  try { return JSON.parse(readFileSync(STATE, 'utf8')) } catch { return { sentUntil: '' } }
}

async function readMachine() {
  if (MACHINE_FILE) return JSON.parse(readFileSync(MACHINE_FILE, 'utf8'))
  const ZKLib = require('node-zklib')
  const zk = new ZKLib(MACHINE_IP, MACHINE_PORT, 15000, 4000)
  try {
    await zk.createSocket()
    const { data } = await zk.getAttendances()
    return data
      .filter((r) => r.deviceUserId !== undefined && r.deviceUserId !== '' && r.recordTime instanceof Date && !Number.isNaN(r.recordTime.getTime()))
      .map((r) => ({ userId: String(r.deviceUserId), at: wallClock(r.recordTime) }))
  } finally {
    await zk.disconnect().catch(() => {})
  }
}

async function send(logs) {
  const res = await fetch(`${API_URL}/api/device/logs`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-device-key': KEY },
    body: JSON.stringify({ logs }),
    signal: AbortSignal.timeout(60_000), // a sleeping free server can take about a minute to wake up
  }).catch(() => {
    throw new Error(`Cannot reach ${API_URL}. Check API_URL and this PC's internet.`)
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`The server said ${res.status}: ${body.error || 'no details'}`)
  return body
}

async function round() {
  const state = loadState()
  const all = await readMachine()
  // The server ignores scans it already has, so a one-day overlap is harmless and covers a late or retried send.
  const since = state.sentUntil ? new Date(new Date(state.sentUntil.replace(' ', 'T')).getTime() - 86_400_000) : null
  const fresh = all.filter((l) => !since || new Date(l.at.replace(' ', 'T')) >= since)
  if (!fresh.length) return log(`Nothing new (${all.length} scans on the machine).`)
  let inserted = 0
  for (let i = 0; i < fresh.length; i += BATCH) {
    const r = await send(fresh.slice(i, i + BATCH))
    inserted += r.inserted ?? 0
  }
  const newest = fresh.reduce((a, l) => (l.at > a ? l.at : a), state.sentUntil || '')
  writeFileSync(STATE, JSON.stringify({ sentUntil: newest }))
  log(`Sent ${fresh.length} scans, ${inserted} were new.`)
}

async function main() {
  const once = process.argv.includes('--once')
  log(`Bridge started. Machine ${MACHINE_FILE || `${MACHINE_IP}:${MACHINE_PORT}`}, server ${API_URL}, every ${EVERY / 60_000} min.`)
  let failures = 0
  for (;;) {
    try {
      await round()
      failures = 0
    } catch (e) {
      failures++
      log(`Could not finish this round (try ${failures}): ${e instanceof Error ? e.message : e}`)
      if (once) process.exit(1)
    }
    if (once) return
    // After a failure try again soon, then less often; never hammer the machine or the server.
    const wait = failures ? Math.min(EVERY, 30_000 * 2 ** (failures - 1)) : EVERY
    await new Promise((r) => setTimeout(r, wait))
  }
}
main()

import { beforeEach, describe, expect, it } from 'vitest'
import { useDeviceClient, zkClient, type RawLog } from '../src/services/device.js'
import { api, bearer, fullEmployee, makeUser, resetDb, setupSuperadmin } from './helpers.js'

beforeEach(resetDb)

let machine: RawLog[] = []
let down = false
useDeviceClient({
  fetchLogs: async () => {
    if (down) throw new Error('machine is off')
    return machine
  },
  ping: async () => ({ users: 3, logs: machine.length }),
})

async function setup() {
  const boss = await setupSuperadmin()
  const t = bearer(boss.accessToken)
  const s = (await api().get('/api/data').set(t)).body.settings
  await api().put('/api/settings').set(t).send({ ...s, deviceIp: '10.0.0.5', devicePort: '4370' }).expect(200)
  return { boss, t }
}
const punches = async (t: Record<string, string>) => (await api().get('/api/data').set(t)).body.punches

describe('pulling from the machine', () => {
  it('needs an address first', async () => {
    const boss = await setupSuperadmin()
    const res = await api().post('/api/device/sync').set(bearer(boss.accessToken))
    expect(res.status).toBe(400)
  })

  it('turns scans into punches and adds unknown people as waiting for details', async () => {
    const { t } = await setup()
    machine = [
      { userId: '5', at: '2026-05-04 08:58:10' },
      { userId: '5', at: '2026-05-04 17:03:00' },
      { userId: '6', at: '2026-05-04 09:20:00' },
    ]
    const res = await api().post('/api/device/sync').set(t)
    expect(res.body).toMatchObject({ fetched: 3, inserted: 3, newPeople: 2 })
    const data = (await api().get('/api/data').set(t)).body
    expect(data.employees.map((e: { id: string; name: string; joined: string }) => [e.id, e.name, e.joined])).toEqual([
      ['5', '', '2026-05-04'],
      ['6', '', '2026-05-04'],
    ])
    expect(data.punches).toEqual([
      { userId: '5', date: '2026-05-04', in: 538, out: 1023 },
      { userId: '6', date: '2026-05-04', in: 560, out: null },
    ])
  })

  it('is safe to run again, and later scans complete the day', async () => {
    const { t } = await setup()
    machine = [{ userId: '5', at: '2026-05-04 09:00:00' }]
    await api().post('/api/device/sync').set(t).expect(200)
    const again = await api().post('/api/device/sync').set(t)
    expect(again.body).toMatchObject({ fetched: 1, inserted: 0, newPeople: 0 })
    machine = [...machine, { userId: '5', at: '2026-05-04 17:30:00' }]
    expect((await api().post('/api/device/sync').set(t)).body).toMatchObject({ inserted: 1, newPeople: 0 })
    expect(await punches(t)).toEqual([{ userId: '5', date: '2026-05-04', in: 540, out: 1050 }])
  })

  it('keeps an after-midnight check-out with the evening day once the shift is known', async () => {
    const { t } = await setup()
    await api().post('/api/employees').set(t).send({ id: '8' }).expect(201)
    await api().put('/api/employees/8').set(t).send(fullEmployee({ joined: '2026-04-01', schedules: [{ from: '2026-04-01', shift: 'evening', weeklyOff: null }] })).expect(200)
    machine = [
      { userId: '8', at: '2026-05-04 17:02:00' },
      { userId: '8', at: '2026-05-05 01:10:00' },
      { userId: '8', at: '2026-05-05 17:00:00' },
    ]
    await api().post('/api/device/sync').set(t).expect(200)
    expect(await punches(t)).toEqual([
      { userId: '8', date: '2026-05-04', in: 1022, out: 1510 },
      { userId: '8', date: '2026-05-05', in: 1020, out: null },
    ])
  })

  it('re-reads old scans when a person is given an evening shift', async () => {
    const { t } = await setup()
    machine = [{ userId: '8', at: '2026-05-04 17:02:00' }, { userId: '8', at: '2026-05-05 01:10:00' }]
    await api().post('/api/device/sync').set(t).expect(200)
    // Without a shift, the 1:10 AM scan looks like a separate early arrival.
    expect((await punches(t)).map((p: { date: string }) => p.date)).toEqual(['2026-05-04', '2026-05-05'])
    await api().put('/api/employees/8').set(t).send(fullEmployee({ joined: '2026-04-01', schedules: [{ from: '2026-04-01', shift: 'evening', weeklyOff: null }] })).expect(200)
    expect(await punches(t)).toEqual([{ userId: '8', date: '2026-05-04', in: 1022, out: 1510 }])
  })

  it('reports an unreachable machine and remembers the failure', async () => {
    const { t } = await setup()
    down = true
    const res = await api().post('/api/device/sync').set(t)
    down = false
    expect(res.status).toBe(500)
    const status = (await api().get('/api/device/status').set(t)).body
    expect(status).toMatchObject({ configured: true, lastSync: { ok: false } })
    expect(status.lastSync.error).toContain('machine is off')
    machine = []
    await api().post('/api/device/sync').set(t).expect(200)
    expect((await api().get('/api/device/status').set(t)).body.lastSync.ok).toBe(true)
  })

  it('tests the connection', async () => {
    const { t } = await setup()
    machine = []
    expect((await api().post('/api/device/test').set(t)).body).toMatchObject({ ok: true, users: 3 })
  })

  it('wraps connection failures from the real client as a clear message', async () => {
    await expect(zkClient.ping('127.0.0.1', 9)).rejects.toThrow(/Could not reach the machine/)
  }, 30000)
})

describe('pushing scans from a bridge', () => {
  const body = { logs: [{ userId: '3', at: '2026-05-04T09:05:00' }, { userId: '3', at: '2026-05-04 17:10' }] }
  it('needs the business\'s device key', async () => {
    const boss = await setupSuperadmin()
    expect((await api().post('/api/device/logs').send(body)).status).toBe(401)
    expect((await api().post('/api/device/logs').set('x-device-key', 'wrong').send(body)).status).toBe(401)
    // Until a key is made, there is nothing to match.
    expect((await api().get('/api/device/status').set(bearer(boss.accessToken))).body.pushEnabled).toBe(false)
  })
  it('stores scans for the business that owns the key, and a new key replaces the old', async () => {
    const boss = await setupSuperadmin()
    const t = bearer(boss.accessToken)
    const key = (await api().post('/api/device/key').set(t)).body.key as string
    expect((await api().get('/api/device/status').set(t)).body.pushEnabled).toBe(true)
    const res = await api().post('/api/device/logs').set('x-device-key', key).send(body)
    expect(res.body).toMatchObject({ fetched: 2, inserted: 2, newPeople: 1 })
    expect(await punches(t)).toEqual([{ userId: '3', date: '2026-05-04', in: 545, out: 1030 }])
    const newer = (await api().post('/api/device/key').set(t)).body.key as string
    expect((await api().post('/api/device/logs').set('x-device-key', key).send(body)).status).toBe(401)
    expect((await api().post('/api/device/logs').set('x-device-key', newer).send(body)).status).toBe(200)
  })
  it('rejects malformed scans', async () => {
    const boss = await setupSuperadmin()
    const key = (await api().post('/api/device/key').set(bearer(boss.accessToken))).body.key as string
    const post = (logs: unknown) => api().post('/api/device/logs').set('x-device-key', key).send({ logs })
    expect((await post('nope')).status).toBe(400)
    expect((await post([{ userId: '', at: '2026-05-04 09:00:00' }])).status).toBe(400)
    expect((await post([{ userId: '1', at: 'yesterday' }])).status).toBe(400)
    expect((await post([{ userId: '1', at: '2026-13-45 09:00:00' }])).status).toBe(400)
  })
  it('an admin can read status but employees cannot', async () => {
    const boss = await setupSuperadmin()
    const admin = await makeUser(boss.accessToken, { name: 'Ana', email: 'ana@example.com', role: 'admin' })
    expect((await api().get('/api/device/status').set(bearer(admin.accessToken))).status).toBe(200)
  })
})

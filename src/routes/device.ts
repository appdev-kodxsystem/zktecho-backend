import { Router, type NextFunction, type Request, type Response } from 'express'
import { unauthorized } from '../lib/errors.js'
import { authenticate, orgOf, requireRole, staffOnly, withOrg } from '../middleware/auth.js'
import { deviceStatus, ingestLogs, orgForDeviceKey, parseLogs, pullFromDevice, rotateDeviceKey, testDevice } from '../services/device.js'

export const device = Router()

/** A bridge on a business's network proves itself with that business's key instead of a login. */
device.post('/logs', async (req, res) => {
  const orgId = await orgForDeviceKey(String(req.headers['x-device-key'] ?? ''))
  if (orgId === null) throw unauthorized('Wrong device key.')
  res.json(await ingestLogs(orgId, parseLogs(req.body?.logs)))
})

device.use(authenticate(), staffOnly, withOrg)

device.get('/status', async (req, res) => {
  res.json(await deviceStatus(orgOf(req)))
})
device.post('/sync', async (req, res) => {
  res.json(await pullFromDevice(orgOf(req), 'pull'))
})
device.post('/test', requireRole('admin', 'superadmin'), async (req, res) => {
  res.json({ ok: true, ...(await testDevice(orgOf(req))) })
})
/** A new key for the bridge. The old one stops working. The key is shown once and cannot be read back. */
device.post('/key', async (req, res) => {
  res.status(201).json({ key: await rotateDeviceKey(orgOf(req)) })
})

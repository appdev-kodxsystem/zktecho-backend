import { Router } from 'express'
import { me, orgOf, requireRole } from '../middleware/auth.js'
import { rebuildAll } from '../services/device.js'
import { brandingSchema, getSettings, saveBranding, saveSettings, settingsSchema } from '../services/settings.js'

export const settings = Router()

/** Pay rules and the machine's address change what everyone is paid, so only a super admin may edit them. */
settings.put('/', requireRole('superadmin'), async (req, res) => {
  const orgId = orgOf(req)
  const next = settingsSchema.parse(req.body)
  const current = await getSettings(orgId)
  await saveSettings(orgId, { ...current, ...next })
  await rebuildAll(orgId)
  res.json({ settings: await getSettings(orgId) })
})

/** The business's name, logo and colours. The super admin and the business's own admin may change them. */
settings.put('/branding', requireRole('admin', 'superadmin'), async (req, res) => {
  const orgId = orgOf(req)
  await saveBranding(orgId, brandingSchema.parse(req.body))
  res.json({ settings: await getSettings(orgId), by: me(req).role })
})

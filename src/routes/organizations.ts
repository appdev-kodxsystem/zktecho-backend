import { Router } from 'express'
import { z } from 'zod'
import { notFound } from '../lib/errors.js'
import { emailRule, passwordRule } from '../lib/password.js'
import { me, orgOf, requireRole } from '../middleware/auth.js'
import { addAdmin, addBusinessFor, businessesOf, deleteBusinessOf, listAdmins, removeAdmin, resetAdminPassword, setAdmin } from '../services/organizations.js'
import { publicUser } from '../services/users.js'

/** The owner's side of their businesses: starting another, its admins, and closing it down. Only the owner (super admin) gets in. */
export const business = Router()
business.use(requireRole('superadmin'))

const idOf = (v: string | string[]) => {
  const id = Number(v)
  if (!Number.isInteger(id) || id < 1) throw notFound('That admin does not exist.')
  return id
}

business.get('/', async (req, res) => {
  res.json({ businesses: await businessesOf(me(req).id) })
})

/** Starts another business, owned by the same person. */
business.post('/', async (req, res) => {
  const { name } = z.object({ name: z.string().trim().min(1, 'Enter the business name.').max(80) }).parse(req.body)
  const id = await addBusinessFor(me(req).id, name)
  res.status(201).json({ business: { id, name }, businesses: await businessesOf(me(req).id) })
})

business.delete('/', async (req, res) => {
  await deleteBusinessOf(me(req).id, orgOf(req)) // takes its people, records and accounts with it
  res.status(204).end()
})

const adminBody = z.object({ name: z.string().trim().min(1, 'Enter a name.').max(60), email: emailRule, password: passwordRule })

business.get('/admins', async (req, res) => {
  res.json({ admins: (await listAdmins(orgOf(req))).map(publicUser) })
})

business.post('/admins', async (req, res) => {
  const orgId = orgOf(req)
  const userId = await addAdmin(orgId, adminBody.parse(req.body))
  const admins = await listAdmins(orgId)
  res.status(201).json({ admin: publicUser(admins.find((a) => a.id === userId)!) })
})

const patchBody = z.object({ name: z.string().trim().min(1).max(60).optional(), active: z.boolean().optional() })

business.patch('/admins/:adminId', async (req, res) => {
  res.json({ admin: publicUser(await setAdmin(orgOf(req), idOf(req.params.adminId), patchBody.parse(req.body))) })
})

business.delete('/admins/:adminId', async (req, res) => {
  await removeAdmin(orgOf(req), idOf(req.params.adminId))
  res.status(204).end()
})

business.post('/admins/:adminId/reset-password', async (req, res) => {
  const { password } = z.object({ password: passwordRule }).parse(req.body)
  await resetAdminPassword(orgOf(req), idOf(req.params.adminId), password)
  res.status(204).end()
})

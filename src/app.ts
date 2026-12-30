import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import { config } from './config.js'
import { authenticate, withOrg } from './middleware/auth.js'
import { errorHandler, notFoundHandler } from './middleware/error.js'
import { auth } from './routes/auth.js'
import { data } from './routes/data.js'
import { device } from './routes/device.js'
import { employees } from './routes/employees.js'
import { business } from './routes/organizations.js'
import { settings } from './routes/settings.js'
import { users } from './routes/users.js'

export function createApp() {
  const app = express()
  if (config.trustProxy) app.set('trust proxy', 1)
  app.disable('x-powered-by')
  app.use(helmet())
  app.use(cors({ origin: config.frontendOrigins, credentials: false }))
  app.use(express.json({ limit: '5mb' }))

  app.get('/api/health', (_req, res) => void res.json({ ok: true }))
  app.use('/api/auth', auth)
  app.use('/api/device', device)
  app.use('/api/business', authenticate(), withOrg, business)
  app.use('/api/data', authenticate(), withOrg, data)
  app.use('/api/settings', authenticate(), withOrg, settings)
  app.use('/api/employees', authenticate(), withOrg, employees)
  app.use('/api/users', authenticate(), withOrg, users)

  app.use(notFoundHandler)
  app.use(errorHandler)
  return app
}

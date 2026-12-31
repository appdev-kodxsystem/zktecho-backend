import { assertConfig, config } from './config.js'
import { createApp } from './app.js'
import { pool } from './db.js'
import { migrate } from './migrate.js'
import { startDeviceScheduler } from './services/device.js'
import { purgeRemovedPeople } from './services/employees.js'
import { purgeOldTokens } from './services/tokens.js'

assertConfig()
await migrate((m) => console.log(m))
const server = createApp().listen(config.port, () => console.log(`API ready on http://localhost:${config.port} (${config.timezone})`))
startDeviceScheduler()
purgeRemovedPeople(true).catch(() => {})
setInterval(() => {
  purgeOldTokens().catch(() => {})
  purgeRemovedPeople(true).catch(() => {})
}, 6 * 3600_000).unref()

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => server.close(() => pool.end().then(() => process.exit(0))))

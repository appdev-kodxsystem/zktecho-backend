import { migrate } from '../migrate.js'
import { pool } from '../db.js'

await migrate(console.log)
console.log('Database is up to date.')
await pool.end()

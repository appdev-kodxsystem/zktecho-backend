/**
 * Fills an EMPTY database with two businesses: a restaurant's worth of demo people and two months of machine scans
 * (the second business starts empty), pushed through the same code that reads the real machine. For trying the app out, never for production.
 *
 *   npm run seed-demo
 */
import { pool } from '../db.js'
import { hashPassword } from '../lib/password.js'
import { migrate } from '../migrate.js'
import { fillWithDemoData, staff } from './demoData.js'

await migrate()
if ((await pool.query('SELECT (SELECT count(*) FROM employees) + (SELECT count(*) FROM users) + (SELECT count(*) FROM organizations) AS n')).rows[0].n > 0) {
  console.error('The database is not empty. Refusing to add demo data.')
  process.exit(1)
}

const org = (await pool.query(`INSERT INTO organizations (name) VALUES ('Demo Restaurant') RETURNING id`)).rows[0].id as number
const second = (await pool.query(`INSERT INTO organizations (name, theme) VALUES ('Second Business', $1) RETURNING id`, [{ brand: '#0f2f4a', accent: '#0b5fa5', morning: '#0a7d7d', evening: '#7a4fd6' }])).rows[0].id as number
const result = await fillWithDemoData(org)

const hash = await hashPassword('Demo1234')
await pool.query(`INSERT INTO users (email, name, password_hash, role, org_id) VALUES ('super@demo.test', 'Demo Owner', $1, 'superadmin', $2), ('sara@demo.test', 'Sara Khan', $1, 'superadmin', $3)`, [hash, org, second])
await pool.query(`INSERT INTO users (email, name, password_hash, role, org_id) VALUES ('admin@demo.test', 'Demo Admin', $1, 'admin', $2)`, [hash, org])
await pool.query(`INSERT INTO users (email, name, password_hash, role, employee_id, org_id) VALUES ('bilal@demo.test', 'Bilal Ahmed', $1, 'employee', '2', $2)`, [hash, org])
console.log(`Added 2 businesses, each with its owner; Demo Restaurant has ${staff.length} employees, ${result.inserted} scans, ${result.daysUpdated} working days.`)
console.log('Sign in with super@demo.test (owner of Demo Restaurant), admin@demo.test (its admin), bilal@demo.test (its employee) or sara@demo.test (owner of Second Business). Password: Demo1234')
await pool.end()

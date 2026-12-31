/**
 * Adds the demo people and two months of scans to every business that has no employees yet. Nothing that is
 * already there is changed or removed, and a business with employees is skipped. For trying the app out.
 *
 *   npm run fill-demo-data
 */
import { pool } from '../db.js'
import { migrate } from '../migrate.js'
import { fillWithDemoData } from './demoData.js'

try {
  await migrate()
  const { rows } = await pool.query(
    'SELECT o.id, o.name FROM organizations o WHERE NOT EXISTS (SELECT 1 FROM employees e WHERE e.org_id = o.id) ORDER BY o.id',
  )
  if (!rows.length) console.log('Every business already has employees. Nothing to add.')
  for (const o of rows as { id: number; name: string }[]) {
    const r = await fillWithDemoData(o.id)
    console.log(`${o.name}: added demo people, ${r.inserted} scans, ${r.daysUpdated} working days.`)
  }
} finally {
  await pool.end()
}

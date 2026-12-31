// Entry point when the API runs on Vercel (one serverless function that serves every /api request).
// The server is compiled first (npm run build) and this file loads the compiled code from dist/.
import { assertConfig } from '../dist/config.js'
import { createApp } from '../dist/app.js'
import { migrate } from '../dist/migrate.js'

assertConfig()
const app = createApp()
let ready = null

export default async function handler(req, res) {
  // Bring the database up to date once per warm instance (safe to repeat; it only applies what is missing).
  ready ??= migrate().catch((e) => {
    ready = null
    throw e
  })
  try {
    await ready
  } catch (e) {
    console.error('Database not ready:', e)
    res.statusCode = 503
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ error: 'The database is not reachable right now. Please try again in a moment.' }))
    return
  }
  return app(req, res)
}

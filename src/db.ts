import pg from 'pg'
import { config } from './config.js'

// Dates are handled as plain YYYY-MM-DD text everywhere, never as JavaScript dates.
pg.types.setTypeParser(1082, (v) => v)
// "timestamp without time zone" holds the restaurant's wall-clock time; keep it as text too.
pg.types.setTypeParser(1114, (v) => v)
// Counts and sums come back as bigint; they are small here.
pg.types.setTypeParser(20, (v) => Number(v))

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: Number(process.env.DB_POOL_MAX ?? 10) })

// A hosted database drops idle connections (Neon puts a free database to sleep). The pool opens a new one when
// needed; without this handler the drop would crash the whole server.
pool.on('error', (e) => console.warn('Database connection dropped, will reconnect:', e.message))

export type Db = Pick<pg.Pool, 'query'>

/** Runs `fn` in one transaction: all of it happens or none of it. */
export async function transaction<T>(fn: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {})
    throw error
  } finally {
    client.release()
  }
}

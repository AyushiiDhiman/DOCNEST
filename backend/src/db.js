import pg from 'pg';
import { readFileSync } from 'node:fs';
import { config } from './config.js';

pg.types.setTypeParser(1082, (v) => v);        // date -> 'YYYY-MM-DD' (no timezone shifts)
pg.types.setTypeParser(20, (v) => Number(v));  // bigint -> number

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
pool.on('error', (e) => console.error('PostgreSQL pool error:', e.message));

export const query = (text, params) => pool.query(text, params);

export async function tx(fn) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const out = await fn(c);
    await c.query('commit');
    return out;
  } catch (e) {
    await c.query('rollback').catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

export async function migrate() {
  const c = await pool.connect();
  try {
    await c.query('select pg_advisory_lock(727274)'); // one process migrates at a time
    await c.query(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  } finally {
    await c.query('select pg_advisory_unlock(727274)').catch(() => {});
    c.release();
  }
}

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s) => UUID.test(String(s));

// Host, port and database name only. Never print the password.
export function dbTarget() {
  try { const u = new URL(config.databaseUrl); return `${u.hostname}:${u.port || 5432}/${u.pathname.slice(1)}`; } catch { return 'DATABASE_URL'; }
}

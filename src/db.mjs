// Database adapter: Postgres (pg) in production, embedded Postgres (pglite) for local dev.
// Same SQL dialect both ways.
import fs from 'node:fs';
import path from 'node:path';

let impl = null;

export async function db() {
  if (impl) return impl;
  const url = process.env.DATABASE_URL;
  if (url) {
    const { default: pg } = await import('pg');
    const needsSsl = /sslmode=require|neon\.tech|supabase\.co|render\.com/.test(url);
    const pool = new pg.Pool({
      connectionString: url,
      max: Number(process.env.PG_POOL_MAX || 4),
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
      idleTimeoutMillis: 5000,
      connectionTimeoutMillis: 12000,
    });
    impl = {
      kind: 'pg',
      query: (text, params) => pool.query(text, params),
      exec: async (sql) => { await pool.query(sql); },
      async withLock(fn) {
        const c = await pool.connect();
        try {
          await c.query('BEGIN');
          await c.query('SELECT pg_advisory_xact_lock(918273645)');
          const r = await fn({
            query: (t, p) => c.query(t, p),
          });
          await c.query('COMMIT');
          return r;
        } catch (e) {
          await c.query('ROLLBACK').catch(() => {});
          throw e;
        } finally {
          c.release();
        }
      },
      async close() { await pool.end(); },
    };
  } else {
    if (process.env.VERCEL === '1') throw new Error('DATABASE_URL is not set on the server');
    const { PGlite } = await import('@electric-sql/pglite');
    const dir = process.env.PGLITE_DIR || path.resolve('.pgdata');
    fs.mkdirSync(dir, { recursive: true });
    const pg = new PGlite(dir);
    let chain = Promise.resolve();
    const serial = (fn) => {
      const p = chain.then(fn, fn);
      chain = p.then(() => {}, () => {});
      return p;
    };
    impl = {
      kind: 'pglite',
      query: (text, params) => serial(() => pg.query(text, params)),
      exec: (sql) => serial(() => pg.exec(sql)),
      // pglite has one connection: serialize the whole unit of work.
      withLock(fn) {
        return serial(async () => {
          await pg.exec('BEGIN');
          try {
            const r = await fn({ query: (t, p) => pg.query(t, p) });
            await pg.exec('COMMIT');
            return r;
          } catch (e) {
            await pg.exec('ROLLBACK').catch(() => {});
            throw e;
          }
        });
      },
      async close() { await pg.close(); },
    };
  }
  return impl;
}

export async function migrate() {
  const d = await db();
  const sql = fs.readFileSync(new URL('./schema.sql', import.meta.url), 'utf8');
  await d.exec(sql);
}

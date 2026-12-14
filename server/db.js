'use strict';
/* Database adapter. SQLite (built into Node 22+) by default; PostgreSQL when DATABASE_URL is set.
   Both expose: all(sql,p) get(sql,p) run(sql,p) tx(async t => ...)  with '?' placeholders. */
const path = require('path');
const fs = require('fs');
const SCHEMA = require('./schema');

let impl;
const usePg = !!process.env.DATABASE_URL;

function makeSqlite() {
  const { DatabaseSync } = require('node:sqlite');
  const dir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
  fs.mkdirSync(dir, { recursive: true });
  const file = process.env.SQLITE_FILE || path.join(dir, 'quiz.db');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=5000;');
  const cache = new Map();
  const prep = (sql) => { let s = cache.get(sql); if (!s) { s = db.prepare(sql); cache.set(sql, s); } return s; };
  const direct = {
    all: (sql, p = []) => prep(sql).all(...p),
    get: (sql, p = []) => prep(sql).get(...p) || null,
    run: (sql, p = []) => { const r = prep(sql).run(...p); return { changes: Number(r.changes) }; },
    forUpdate: ''
  };
  // One global lock so a transaction on the single connection can never interleave with other statements.
  let chain = Promise.resolve();
  const locked = (fn) => { const p = chain.then(fn, fn); chain = p.then(() => {}, () => {}); return p; };
  return {
    kind: 'sqlite', file,
    all: (s, p) => locked(() => direct.all(s, p)),
    get: (s, p) => locked(() => direct.get(s, p)),
    run: (s, p) => locked(() => direct.run(s, p)),
    exec: (s) => locked(() => db.exec(s)),
    tx: (fn) => locked(async () => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const t = { all: async (s, p) => direct.all(s, p), get: async (s, p) => direct.get(s, p), run: async (s, p) => direct.run(s, p), forUpdate: '' };
        const r = await fn(t);
        db.exec('COMMIT');
        return r;
      } catch (e) { try { db.exec('ROLLBACK'); } catch (x) {} throw e; }
    }),
    close: () => db.close()
  };
}

function makePg() {
  const { Pool, types } = require('pg');
  types.setTypeParser(20, (v) => parseInt(v, 10)); // BIGINT -> number
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: parseInt(process.env.PG_POOL_MAX || '20', 10),
    ssl: process.env.PGSSL === 'disable' || /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false }
  });
  const conv = (sql) => { let i = 0; return sql.replace(/\?/g, () => '$' + (++i)); };
  const mk = (q) => ({
    all: async (s, p = []) => (await q.query(conv(s), p)).rows,
    get: async (s, p = []) => (await q.query(conv(s), p)).rows[0] || null,
    run: async (s, p = []) => ({ changes: (await q.query(conv(s), p)).rowCount }),
    forUpdate: ' FOR UPDATE'
  });
  const base = mk(pool);
  return {
    kind: 'postgres', ...base,
    exec: async (s) => { await pool.query(s); },
    tx: async (fn) => {
      const c = await pool.connect();
      try { await c.query('BEGIN'); const r = await fn(mk(c)); await c.query('COMMIT'); return r; }
      catch (e) { try { await c.query('ROLLBACK'); } catch (x) {} throw e; }
      finally { c.release(); }
    },
    close: () => pool.end()
  };
}

async function init() {
  impl = usePg ? makePg() : makeSqlite();
  for (const ddl of SCHEMA) await impl.exec(ddl);
  return impl;
}
module.exports = { init, get db() { return impl; } };

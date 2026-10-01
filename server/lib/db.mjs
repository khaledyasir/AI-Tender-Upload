// The one place the app talks to SQL Server.
//
//  - Connection settings come from .env (sensible localhost / Windows-auth
//    defaults), so a fresh machine only edits DB_* if its setup differs.
//  - The database, schema and demo data are created on first connect — no
//    separate setup step for a plain `git clone && npm install && npm run dev:all`.
//  - The pool is cached as a PROMISE (no first-call race) and dropped if it ever
//    errors, so a SQL Server restart self-heals on the next request instead of
//    wedging the API until you restart it.

import 'dotenv/config';
import sql from 'mssql/msnodesqlv8.js';
import { applySchema } from './schema.mjs';
import { applySeed } from './reference-data.mjs';
import { seedAdminUser } from './user-auth.mjs';

const DB_SERVER = process.env.DB_SERVER || 'localhost';
const DB_NAME = process.env.DB_NAME || process.env.DB_DATABASE || 'TenderJoDB';
const DB_DRIVER = process.env.DB_DRIVER || 'ODBC Driver 17 for SQL Server';
// Windows auth by default; set DB_USER (+ DB_PASSWORD) for SQL Server auth.
const auth = process.env.DB_USER
  ? `Uid=${process.env.DB_USER};Pwd=${process.env.DB_PASSWORD || ''};`
  : 'Trusted_Connection=yes;';

const connString = (db) => `Driver={${DB_DRIVER}};Server=${DB_SERVER};Database=${db};${auth}`;
const cfg = {
  connectionString: connString(DB_NAME),
  requestTimeout: 60000,
  pool: { max: 10, min: 0, idleTimeoutMillis: 30000 },
};

async function connectOrCreateDb() {
  try {
    return await new sql.ConnectionPool(cfg).connect();
  } catch (err) {
    if (!/Cannot open database/i.test(err?.message || '')) throw err;
    // DB missing on a fresh SQL Server — create it via master, then retry.
    const master = await new sql.ConnectionPool({ ...cfg, connectionString: connString('master') }).connect();
    try {
      await master.request().batch(`IF DB_ID('${DB_NAME}') IS NULL CREATE DATABASE [${DB_NAME}];`);
    } finally {
      await master.close().catch(() => {});
    }
    return await new sql.ConnectionPool(cfg).connect();
  }
}

let poolPromise = null;

async function build() {
  const pool = await connectOrCreateDb();
  pool.on('error', () => { poolPromise = null; }); // dead pool → next getPool() rebuilds
  await applySchema(pool);    // idempotent: creates tables / adds new columns
  await applySeed(pool);      // idempotent: fills empty reference tables
  await seedAdminUser(pool);  // idempotent: only inserts when users table is empty
  return pool;
}

export async function getPool() {
  if (!poolPromise) {
    poolPromise = build().catch((err) => { poolPromise = null; throw err; });
  }
  const pool = await poolPromise;
  if (!pool.connected && !pool.connecting) {
    poolPromise = null; // stale after a disconnect — rebuild once
    return getPool();
  }
  return pool;
}

// scripts/db/setup.mjs needs a raw connection (no schema/seed side-effects on connect).
export const rawPool = () => connectOrCreateDb();

// The one place the app talks to SQL Server.
//
//  - Connection settings come from .env (sensible localhost / Windows-auth
//    defaults), so a fresh machine only edits DB_* if its setup differs.
//  - The database, schema and demo data are created on first connect, no
//    separate setup step for a plain `git clone && npm install && npm run dev:all`.
//  - The pool is cached as a PROMISE (no first-call race) and dropped if it ever
//    errors, so a SQL Server restart self-heals on the next request instead of
//    wedging the API until you restart it.

import 'dotenv/config';
import sql from 'mssql/msnodesqlv8.js';
import { applySchema, applyOptionalSchema, retryOptionalSchema, USER_COUNTRIES_SQL } from './schema.mjs';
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
    // DB missing on a fresh SQL Server, create it via master, then retry.
    const master = await new sql.ConnectionPool({ ...cfg, connectionString: connString('master') }).connect();
    try {
      await master.request().batch(`IF DB_ID('${DB_NAME}') IS NULL CREATE DATABASE [${DB_NAME}];`);
    } finally {
      await master.close().catch(() => {});
    }
    return await new sql.ConnectionPool(cfg).connect();
  }
}

// Is the users.countries column there? (Added separately so a database account that may not ALTER tables
// cannot break startup or login. Without the column nobody is country-limited.)
let userCountriesReady = false;
export const hasUserCountries = () => userCountriesReady;
async function ensureUserCountries(pool) {
  try {
    await pool.request().batch(USER_COUNTRIES_SQL);
    userCountriesReady = true;
  } catch (err) {
    userCountriesReady = false;
    console.error(
      '[db] Could not add users.countries, so per-user country limits are OFF. Everything else works. ' +
      "Run this once as a database owner to turn them on: ALTER TABLE users ADD countries NVARCHAR(500) NOT NULL DEFAULT ''",
      err.message,
    );
  }
}

let poolPromise = null;

async function build() {
  const pool = await connectOrCreateDb();
  pool.on('error', () => { poolPromise = null; }); // dead pool → next getPool() rebuilds
  await applySchema(pool);    // idempotent: creates tables / adds new columns
  await ensureUserCountries(pool);
  await applyOptionalSchema(pool); // run-log columns + flagged cases: off, not fatal, if the account may not alter tables
  await applySeed(pool);      // idempotent: fills empty reference tables
  await seedAdminUser(pool);  // idempotent: only inserts when users table is empty
  return pool;
}

export async function getPool() {
  if (!poolPromise) {
    poolPromise = build().catch((err) => { poolPromise = null; throw err; });
  }
  const pool = await poolPromise;
  retryOptionalSchema(pool).catch(() => {}); // in the background: picks up columns/tables a database owner added since startup
  if (!pool.connected && !pool.connecting) {
    poolPromise = null; // stale after a disconnect, rebuild once
    return getPool();
  }
  return pool;
}

// scripts/db/setup.mjs needs a raw connection (no schema/seed side-effects on connect).
export const rawPool = () => connectOrCreateDb();

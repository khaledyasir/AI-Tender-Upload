import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import Anthropic from '@anthropic-ai/sdk';
import { openPdf } from './lib/pdf-pages.mjs';
import sql from 'mssql/msnodesqlv8.js';
import fs from 'fs';
import path from 'path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { extractTenderFromUrl, testSocialLogin, submitSocialCode, categorizeError } from './extract-url.mjs';
import { inspectFile } from './lib/links-from-file.mjs';
import { registerJob, finishJob, cancelJob } from './lib/active-jobs.mjs';
import { socialPlatform, PLATFORMS as SOCIAL_PLATFORMS, publicStatus as socialStatus, setCredentials as setSocialCredentials, deleteAccount as deleteSocialAccount, socialKeyConfigured, importSessionCookies } from './lib/social.mjs';
import { updateStatus, startUpdate } from './lib/updater.mjs';
import { hasFlags, optionalSchemaError, retryOptionalSchema } from './lib/schema.mjs';
import { openRunLog, purgeOldLogs, listLogs, logPath, saveRunSummary, LOG_RETENTION_DAYS } from './lib/run-log.mjs';
import { getPool as getConnection, hasUserCountries } from './lib/db.mjs';
import { Semaphore, KeyedLimiter, hostOf, waitForMemory, sleep, isTransient } from './lib/limiter.mjs';
import { getSettings, saveSettings, resetSettings } from './lib/settings.mjs';
import { isAiAccessProblem } from './extract-url.mjs';
import { repairUrl, alternateWww } from './lib/links-from-file.mjs';
import { logUsage } from './lib/usage.mjs';
import { createText } from './lib/deepseek.mjs';
import { getPriorHash, saveUrlState, bumpFail, getUrlStates } from './lib/url-state.mjs';
import { processAllTenderFiles, processTenderFiles } from './lib/attachments.mjs';

// Read each tender's PDF/Word file with Claude whenever a field is missing (default ON;
// SCRAPE_FETCH_PDFS=0 switches it off to save cost). Saving the files is always on.
const PDF_ENRICH = process.env.SCRAPE_FETCH_PDFS !== '0';
import { loadRefs, applyRefs, searchRows, invalidateRefs } from './lib/matching.mjs';
import { approvalProblems, toExportPayload } from './lib/export.mjs';
import { addPendingSource, importSources } from './lib/sources.mjs';
import { parseCsv } from './lib/csv.mjs';
import { ROLES, hashPassword, verifyPassword, requireRole, parseCountries, cleanCountries, allowedCountries, mayUseCountry } from './lib/user-auth.mjs';
import {
  todayISO,
  extractionPrompt,
  systemPrompt,
  withCategories,
  parseTendersJson,
  salvageTenderObjects,
  rowKey,
  REVIEW_PROMPT,
  dupKey,
  mergeDuplicateRows,
  isUnclearRow,
  normaliseTender,
  IMAGE_TYPES,
  DOCX_TYPE,
  EXT_BY_TYPE,
  sourceBlockFor,
  resolveEntityId,
  insertTender,
  updateTender,
  mapTenderRow,
} from './lib/extraction.mjs';

// A stray rejection or a background error (e.g. a dropped DB socket) should be
// logged, not silently kill a local, long-running tool.
process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));
process.on('uncaughtException', (err) => console.error('[uncaughtException]', err));

const app = express();
const port = process.env.API_PORT || 3010; // vite proxies /api and /data here

// The browser reaches this API through Vite's dev proxy (same-origin), so no
// CORS middleware is required. Keep a permissive header for direct calls/tools.
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Headers', 'Content-Type, X-Api-Key');
  res.header('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
// ── Auth ───────────────────────────────────────────────────────────────────
// Multi-user accounts, DB-backed (lib/user-auth.mjs). The very first account
// is seeded from ADMIN_USER/ADMIN_PASS on first run (lib/db.mjs) so a fresh
// clone can still log in; every account after that is created through the
// admin's "Manage users" page and lives only in the database. Sessions map a
// bearer token to {id, username, role} so routes can check permission level,
// not just "is logged in".
const sessions = new Map(); // token -> { id, username, role, createdAt }, cleared on restart
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // a leaked token shouldn't work forever

// Brute-force guard: 5 bad passwords for a username locks it out for 5
// minutes. In-memory (resets on restart), enough for a small internal team,
// not a substitute for a real WAF if this ever faces the open internet.
const loginAttempts = new Map(); // lowercased username -> { count, lockedUntil }
const LOGIN_MAX_ATTEMPTS = 5;
const LOGIN_LOCKOUT_MS = 5 * 60 * 1000;
function loginLockedSecondsLeft(username) {
  const rec = loginAttempts.get(username.toLowerCase());
  return rec?.lockedUntil && Date.now() < rec.lockedUntil ? Math.ceil((rec.lockedUntil - Date.now()) / 1000) : 0;
}
function recordLoginFailure(username) {
  const key = username.toLowerCase();
  const rec = loginAttempts.get(key) || { count: 0, lockedUntil: 0 };
  rec.count += 1;
  if (rec.count >= LOGIN_MAX_ATTEMPTS) { rec.lockedUntil = Date.now() + LOGIN_LOCKOUT_MS; rec.count = 0; }
  loginAttempts.set(key, rec);
}
const clearLoginFailures = (username) => loginAttempts.delete(username.toLowerCase());

// Reject unauthenticated /api/* BEFORE the body parser runs, so anonymous
// callers can't force a 50 MB parse.
// Server-to-server: the TenderJo site pulls approved tenders with a shared key
// (EXPORT_API_KEY) instead of a user session. Unset key = API-key access is off.
function exportKeyOk(req) {
  const want = process.env.EXPORT_API_KEY || '';
  const got = String(req.headers['x-api-key'] || '');
  if (!want || want.length < 16 || got.length !== want.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

app.use('/api', (req, res, next) => {
  if (req.method === 'OPTIONS' || req.path === '/login' || req.path === '/logout') return next();
  if (req.path.startsWith('/export/') && exportKeyOk(req)) {
    req.user = { id: 0, username: 'export-api', role: 'editor', createdAt: Date.now() };
    return next();
  }
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const session = sessions.get(token);
  if (!session || Date.now() - session.createdAt > SESSION_TTL_MS) {
    sessions.delete(token);
    return res.status(401).json({ error: 'Your session has ended. Please sign in again' });
  }
  req.user = session;
  next();
});

app.use(express.json({ limit: '50mb' }));

// Country access: a user limited to some countries (Users page) gets a 403 for any other country,
// in the query string or the JSON body. Multipart uploads are checked inside their routes.
app.use('/api', (req, res, next) => {
  if (!allowedCountries(req.user).length) return next();
  const fields = [
    req.query?.country, req.query?.countryCode,
    req.body?.country, req.body?.countryCode, req.body?.region,
    ...(Array.isArray(req.body?.tenders) ? req.body.tenders.map((t) => t?.country) : []),
  ];
  // Fail closed: ?country[]=SA or {"country":["SA"]} must not slip past as "not a string" and then be read as SA by a route.
  if (fields.some((c) => c != null && typeof c !== 'string'))
    return res.status(400).json({ error: 'Please choose a country first' });
  // Saving tenders: the country the row will really get is body.country, or 'JO' when it is missing. Check THAT
  // (a blank country must not slip past as "nothing asked"), and refuse anything that is not a 2-letter code.
  // Express routes ignore case, a trailing slash and doubled slashes, so compare the path the same way it is routed.
  const route = req.path.toLowerCase().replace(/\/{2,}/g, '/').replace(/\/+$/, '');
  if (req.method === 'POST' && (route === '/tenders' || route === '/tenders/bulk')) {
    const rows = route === '/tenders' ? [req.body] : Array.isArray(req.body?.tenders) ? req.body.tenders : [];
    for (const t of rows) {
      const cc = String(t?.country || 'JO').trim().toUpperCase();
      if (!/^[A-Z]{2}$/.test(cc)) return res.status(400).json({ error: 'Please choose a country first' });
      if (!mayUseCountry(req.user, cc)) return res.status(403).json({ error: 'Your account does not have access to that country. Ask an administrator to add it.' });
      if (t && typeof t === 'object') t.country = cc; // store exactly what was checked
    }
  }
  const asked = fields.filter((c) => typeof c === 'string' && c.trim());
  if (asked.some((c) => !mayUseCountry(req.user, c)))
    return res.status(403).json({ error: 'Your account does not have access to that country. Ask an administrator to add it.' });
  next();
});

// For routes that address a row by id: is that row in a country this user may use? (table/column are fixed strings.)
const NO_COUNTRY_ACCESS = { error: 'Your account does not have access to that country. Ask an administrator to add it.' };
async function rowCountryOk(req, conn, table, column, id) {
  if (!allowedCountries(req.user).length || !Number.isInteger(Number(id)) || !Number(id)) return true;
  const r = await conn.request().input('id', sql.Int, Number(id)).query(`SELECT ${column} AS c FROM ${table} WHERE id = @id`);
  return !r.recordset.length || mayUseCountry(req.user, r.recordset[0].c);
}

// SQL fragment limiting a list to the user's countries when no single country was asked for.
function countryScope(req, request, column) {
  const list = allowedCountries(req.user);
  if (!list.length) return '';
  const ph = list.map((c, i) => { request.input(`sc${i}`, sql.NVarChar(10), c); return `@sc${i}`; });
  return `${column} IN (${ph.join(',')})`;
}

app.post('/api/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(401).json({ error: 'Invalid username or password' });
  const lockedFor = loginLockedSecondsLeft(username);
  if (lockedFor > 0) return res.status(429).json({ error: `Too many failed attempts. Try again in ${lockedFor}s.` });
  try {
    const conn = await getConnection();
    const r = await conn.request().input('u', sql.NVarChar(50), String(username).trim())
      .query('SELECT * FROM users WHERE username = @u'); // SELECT *: the countries column may not exist yet
    const row = r.recordset[0];
    // Run the same scrypt-cost check either way, if a missing user short-
    // circuited before ever hashing, response time would leak which
    // usernames exist (a real, measurable side channel).
    const ok = row
      ? row.active && verifyPassword(password, row.password_salt, row.password_hash)
      : (verifyPassword(password, 'a'.repeat(32), '00'.repeat(64)), false);
    if (!ok) {
      recordLoginFailure(username);
      return res.status(401).json({ error: 'Invalid username or password' });
    }
    clearLoginFailures(username);
    const token = crypto.randomUUID();
    const countries = row.role === 'admin' ? [] : parseCountries(row.countries);
    sessions.set(token, { id: row.id, username: row.username, role: row.role, countries, createdAt: Date.now() });
    res.json({ token, user: row.username, role: row.role, countries });
  } catch (err) {
    console.error('Error logging in', err);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.post('/api/logout', (req, res) => {
  sessions.delete((req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  res.json({ ok: true });
});

// Lets the frontend re-check its own role without a fresh login, e.g. after
// an admin changes this user's permissions, the NEXT request will 403 and the
// UI can re-fetch this to explain why, instead of just failing silently.
app.get('/api/me', (req, res) => {
  res.json({ username: req.user.username, role: req.user.role, countries: allowedCountries(req.user) });
});

// Any signed-in user changes their OWN password. Needs the current one (so a stolen
// session can't lock the owner out), shares the login brute-force lockout, and signs
// every OTHER device/session of this account out.
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 200;
app.post('/api/me/password', async (req, res) => {
  const current = String(req.body?.currentPassword ?? '');
  const next = String(req.body?.newPassword ?? '');
  if (!req.user?.id) return res.status(403).json({ error: 'This account cannot change a password here' });
  if (next.length < MIN_PASSWORD) return res.status(400).json({ error: `New password must be at least ${MIN_PASSWORD} characters` });
  if (next.length > MAX_PASSWORD) return res.status(400).json({ error: `New password must be at most ${MAX_PASSWORD} characters` });
  const lockedFor = loginLockedSecondsLeft(req.user.username);
  if (lockedFor > 0) return res.status(429).json({ error: `Too many failed attempts. Try again in ${lockedFor}s.` });
  try {
    const conn = await getConnection();
    const r = await conn.request().input('id', sql.Int, req.user.id)
      .query('SELECT password_hash, password_salt FROM users WHERE id = @id AND active = 1');
    const row = r.recordset[0];
    if (!row || !verifyPassword(current, row.password_salt, row.password_hash)) {
      recordLoginFailure(req.user.username);
      return res.status(400).json({ error: 'Current password is incorrect' });
    }
    if (current === next) return res.status(400).json({ error: 'New password must be different from the current one' });
    clearLoginFailures(req.user.username);
    const { salt, hash } = hashPassword(next);
    await conn.request().input('id', sql.Int, req.user.id).input('h', sql.NVarChar(200), hash).input('s', sql.NVarChar(64), salt)
      .query('UPDATE users SET password_hash = @h, password_salt = @s WHERE id = @id');
    const keep = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    for (const [tok, s] of sessions) if (Number(s.id) === Number(req.user.id) && tok !== keep) sessions.delete(tok);
    res.json({ ok: true });
  } catch (err) {
    console.error('Error changing password', err);
    res.status(500).json({ error: 'Failed to change the password' });
  }
});

// ── User management (admin-only) ────────────────────────────────────────
// Three fixed roles, viewer (read-only), editor (read+write), admin
// (+ delete, + manage users, + the danger-zone DB reset). Never returns a
// password hash/salt to the client, under any role.
app.get('/api/users', requireRole('admin'), async (req, res) => {
  try {
    const conn = await getConnection();
    const r = await conn.request().query(
      'SELECT * FROM users ORDER BY id',
    );
    res.json(r.recordset.map((u) => ({ id: u.id, username: u.username, role: u.role, active: u.active, created_at: u.created_at, created_by: u.created_by, countries: parseCountries(u.countries) })));
  } catch (err) {
    console.error('Error listing users', err);
    res.status(500).json({ error: 'Failed to list users' });
  }
});

app.post('/api/users', requireRole('admin'), async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const role = String(req.body?.role || '');
  if (username.length < 3 || username.length > 50)
    return res.status(400).json({ error: 'Username must be 3-50 characters' });
  if (password.length < 8)
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  if (!ROLES.includes(role))
    return res.status(400).json({ error: `role must be one of: ${ROLES.join(', ')}` });
  // Fail closed: never create a user that was meant to be country-limited but would silently end up unlimited.
  if (cleanCountries(req.body?.countries).length && !hasUserCountries())
    return res.status(400).json({ error: 'Country limits are not switched on in the database yet. Ask your administrator to finish the update' });
  try {
    const conn = await getConnection();
    const dupe = await conn.request().input('u', sql.NVarChar(50), username)
      .query('SELECT id FROM users WHERE username = @u');
    if (dupe.recordset.length) return res.status(409).json({ error: 'That username is already taken' });
    const { salt, hash } = hashPassword(password);
    const ins = await conn.request()
      .input('u', sql.NVarChar(50), username)
      .input('h', sql.NVarChar(200), hash)
      .input('s', sql.NVarChar(64), salt)
      .input('r', sql.NVarChar(20), role)
      .input('cb', sql.NVarChar(50), req.user.username)
      .input('c', sql.NVarChar(500), cleanCountries(req.body?.countries).join(','))
      .query(
        hasUserCountries()
          ? `INSERT INTO users (username, password_hash, password_salt, role, created_by, countries) OUTPUT INSERTED.id VALUES (@u, @h, @s, @r, @cb, @c)`
          : `INSERT INTO users (username, password_hash, password_salt, role, created_by) OUTPUT INSERTED.id VALUES (@u, @h, @s, @r, @cb)`,
      );
    res.status(201).json({ id: ins.recordset[0].id, username, role });
  } catch (err) {
    console.error('Error creating user', err);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

// Change a user's role, active flag and/or reset their password. Can't demote/deactivate
// the last active admin, that would lock everyone out of user management for good.
app.patch('/api/users/:id', requireRole('admin'), async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'That item could not be found. Refresh the page and try again' });
  const { role, active } = req.body || {};
  const password = req.body?.password == null ? null : String(req.body.password);
  if (role != null && !ROLES.includes(role))
    return res.status(400).json({ error: `role must be one of: ${ROLES.join(', ')}` });
  if (password != null && (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD))
    return res.status(400).json({ error: `Password must be ${MIN_PASSWORD}-${MAX_PASSWORD} characters` });
  try {
    const conn = await getConnection();
    const target = await conn.request().input('id', sql.Int, id).query('SELECT * FROM users WHERE id = @id');
    if (!target.recordset.length) return res.status(404).json({ error: 'User not found' });
    const willDemote = role != null && role !== 'admin' && target.recordset[0].role === 'admin';
    const willDeactivate = active === false && target.recordset[0].active;
    if ((willDemote || willDeactivate) && target.recordset[0].role === 'admin') {
      const admins = await conn.request().query(
        "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1",
      );
      if (Number(admins.recordset[0].n) <= 1)
        return res.status(400).json({ error: 'Cannot remove the last active admin' });
    }
    const sets = [];
    const rq = conn.request().input('id', sql.Int, id);
    if (role != null) { sets.push('role = @r'); rq.input('r', sql.NVarChar(20), role); }
    if (active != null) { sets.push('active = @a'); rq.input('a', sql.Bit, active ? 1 : 0); }
    if (req.body?.countries != null && !hasUserCountries())
      return res.status(400).json({ error: 'Country limits are not switched on in the database yet. Ask your administrator to finish the update' });
    if (req.body?.countries != null) { sets.push('countries = @c'); rq.input('c', sql.NVarChar(500), cleanCountries(req.body.countries).join(',')); }
    if (password != null) {
      const { salt, hash } = hashPassword(password);
      sets.push('password_hash = @h', 'password_salt = @s');
      rq.input('h', sql.NVarChar(200), hash).input('s', sql.NVarChar(64), salt);
    }
    if (!sets.length) return res.status(400).json({ error: 'There was nothing to change' });
    await rq.query(`UPDATE users SET ${sets.join(', ')} WHERE id = @id`);
    // A deactivated/demoted user's existing sessions should stop working now,
    // not whenever they happen to expire.
    for (const [tok, s] of sessions) if (Number(s.id) === id) sessions.delete(tok); // Number(): the DB hands back ids as text
    res.json({ ok: true });
  } catch (err) {
    console.error('Error updating user', err);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

app.delete('/api/users/:id', requireRole('admin'), async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'That item could not be found. Refresh the page and try again' });
  if (id === Number(req.user.id)) return res.status(400).json({ error: "You can't delete your own account" });
  try {
    const conn = await getConnection();
    const target = await conn.request().input('id', sql.Int, id).query('SELECT role, active FROM users WHERE id = @id');
    if (!target.recordset.length) return res.status(404).json({ error: 'User not found' });
    if (target.recordset[0].role === 'admin' && target.recordset[0].active) {
      const admins = await conn.request().query(
        "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1",
      );
      if (Number(admins.recordset[0].n) <= 1)
        return res.status(400).json({ error: 'Cannot remove the last active admin' });
    }
    await conn.request().input('id', sql.Int, id).query('DELETE FROM users WHERE id = @id');
    for (const [tok, s] of sessions) if (Number(s.id) === id) sessions.delete(tok); // Number(): the DB hands back ids as text
    res.json({ ok: true });
  } catch (err) {
    console.error('Error deleting user', err);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

// 20 MB/file, a base64 PDF must still fit Anthropic's 32 MB request limit.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
const anthropic = new Anthropic({ apiKey: process.env.CLAUDE_API_KEY });
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5';

// DB connection + schema/seed bootstrap live in ./lib/db.mjs (getConnection).

// Ensure the data dir exists and expose it for attachments.
const dataBaseDir = path.join(process.cwd(), 'data');
if (!fs.existsSync(dataBaseDir)) fs.mkdirSync(dataBaseDir, { recursive: true });
app.use('/data', express.static(dataBaseDir));

// Production: if the frontend has been built (`npm run build`), serve it from
// this same process so the whole app is one port. In dev this folder doesn't
// exist and Vite serves the UI + proxies /api and /data here instead.
const distDir = path.join(process.cwd(), 'dist');
const serveBuiltUI = fs.existsSync(path.join(distDir, 'index.html'));
if (serveBuiltUI) app.use(express.static(distDir));

// ── Claude extraction ──────────────────────────────────────────────────────
// prompt / JSON recovery / normalisation / DB path live in ./lib/extraction.mjs

// ── Keeping many links at once safe ─────────────────────────────────────────
// However many links the page sends together, the server itself decides how much runs at once, so a big batch
// can never exhaust memory, hammer one website, or flood the AI service. Extra links simply wait their turn.
// The numbers come from Settings in the website (saved in config/settings.json), else from .env, else the built-in defaults.
const limits = getSettings();
const LINK_SLOTS = new Semaphore(limits.maxParallelLinks);    // links being read at the same time
const HOST_SLOTS = new KeyedLimiter(limits.maxPerHost);       // ...and at most this many from one website
const CLAUDE_SLOTS = new Semaphore(limits.claudeConcurrency); // AI requests in flight at once
const applyLimits = (v) => { LINK_SLOTS.setMax(v.maxParallelLinks); HOST_SLOTS.setMax(v.maxPerHost); CLAUDE_SLOTS.setMax(v.claudeConcurrency); };
const linkBudgetMs = () => getSettings().linkBudgetSeconds * 1000;

// Anyone signed in may READ the numbers (the "Links at once" box follows the server's limit); only admins change them.
app.get('/api/settings', (req, res) => res.json(getSettings()));
app.put('/api/settings', requireRole('admin'), (req, res) => {
  const next = req.body?.reset === true ? resetSettings() : saveSettings(req.body);
  applyLimits(next);
  console.log(`[settings] ${req.user.username} set limits:`, JSON.stringify(next));
  res.json(next);
});
const gatedClaude = {
  messages: { create: (params, opts) => CLAUDE_SLOTS.run(() => anthropic.messages.create(params, opts)) },
  run: (fn) => CLAUDE_SLOTS.run(fn), // the same limit for DeepSeek calls (see createText)
};

// Are there tenders on file that came from this website (same scheme + host)? Used so "page unchanged" never hides a page
// whose tenders were deleted.
async function haveTendersFromSite(conn, url) {
  let origin;
  try { origin = new URL(url).origin; } catch { return true; }
  const like = origin.replace(/[%_[]/g, (c) => `[${c}]`) + '%';
  const r = await conn.request().input('o', sql.NVarChar(500), like).query('SELECT TOP 1 id FROM tenders WHERE source_url LIKE @o');
  return r.recordset.length > 0;
}

// Retry transient Anthropic errors (rate limits / overload / network blips).
// `kind` tags the spend for the usage dashboard (image_extract | translate).
async function callClaudeWithRetry(params, tries = 3, kind = 'image_extract') {
  let lastErr;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      const resp = await anthropic.messages.create(params);
      logUsage(kind, params.model, resp.usage); // fire-and-forget, never block the response on a logging write
      return resp;
    } catch (err) {
      lastErr = err;
      const s = err?.status;
      const retryable =
        s === 429 || s === 500 || s === 502 || s === 503 || s === 529 ||
        err?.name === 'APIConnectionError' || err?.name === 'APIConnectionTimeoutError';
      if (attempt < tries && retryable) {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

// Extract every tender from ONE file (image / PDF / document). Handles big tables
// by continuing the request whenever the model runs out of output budget
// (stop_reason=max_tokens), and salvages complete rows from a truncated tail.
async function extractImageTenders(mediaType, buffer, currentDate, label, refs, note = '') {
  const imageBlock = await sourceBlockFor(mediaType, buffer);
  const collected = [];
  const seenKeys = new Set();
  let extra = '';
  const MAX_ROUNDS = 8;
  let validEmptyAnswer = false;
  let retriedBadReply = false;
  let lastReply = '';

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const resp = await callClaudeWithRetry({
      model: CLAUDE_MODEL,
      max_tokens: 8192,
      // Reading a page needs no reasoning: with it on, a dense newspaper page spent all 8192 tokens "thinking" and returned no text at all
      thinking: { type: 'disabled' },
      // The ID lists are large and identical for every file in a batch, cache them.
      system: [{ type: 'text', text: systemPrompt(refs), cache_control: { type: 'ephemeral' } }],
      messages: [
        { role: 'user', content: [imageBlock, { type: 'text', text: extractionPrompt(currentDate, refs) + note + extra }] },
      ],
    });

    const stop = resp.stop_reason;
    const txt = resp.content.find((c) => c.type === 'text')?.text || '';
    console.log(
      `[extract] ${label} round ${round}: stop_reason=${stop}, ` +
      `out_tokens=${resp.usage?.output_tokens ?? '?'}, chars=${txt.length}`,
    );

    const parsed = parseTendersJson(txt);
    let batch = parsed?.tenders;
    if (!batch || !batch.length) batch = salvageTenderObjects(txt);
    if (parsed) validEmptyAnswer = true; // the AI answered properly (even if with no rows)
    if (!parsed && !batch.length && stop !== 'max_tokens') {
      console.warn(`[extract] ${label} round ${round}: reply is not JSON: ${txt.slice(0, 300).replace(/\s+/g, ' ') || '(empty)'}`);
      if (!retriedBadReply) { // one reminder, a prose reply is usually a one-off
        retriedBadReply = true;
        extra = '\n\nYour previous reply was not the JSON object. Reply with ONLY {"tenders":[...]}; if the document contains no tender notice, reply {"tenders":[]}.';
        continue;
      }
      lastReply = txt;
    }

    const before = collected.length;
    for (const row of batch || []) {
      const key = rowKey(row);
      if (key !== '||' && !seenKeys.has(key)) {
        seenKeys.add(key);
        collected.push(row);
      }
    }

    if (stop !== 'max_tokens') break;                 // model finished
    if (collected.length === before) {                // truncated, no progress
      console.warn(`[extract] ${label}: truncated with no new rows (round ${round}); stopping`);
      break;
    }
    const seen = collected
      .map((r) => r.tenderNumber || r.tndrNameAr || r.tndrNameEn)
      .filter(Boolean)
      .slice(-10);
    extra =
      `\n\nCONTINUATION: you have already returned ${collected.length} tenders` +
      (seen.length ? ` (most recent: ${seen.join(' | ')})` : '') +
      `. Return ONLY the tenders from this image you have NOT listed yet, same JSON shape {"tenders":[...]}. ` +
      `If none remain, return {"tenders":[]}.`;
  }

  if (!collected.length) {
    // "found nothing" (a news-only issue, a banner) is not the same as "the AI broke": say which one it was
    if (validEmptyAnswer || (lastReply && !/"tenders"/.test(lastReply))) throw new Error('no tender notice was found in this file (the AI read it and found none). If you can see one, upload just that page or a clearer image.');
    throw new Error('the AI did not return valid tender data for this file, try again');
  }

  // Second look: the AI re-reads the page and splits merged rows, adds missed ones and drops non-tenders / duplicates.
  // Only a complete, parseable answer replaces the first list; anything else keeps it.
  try {
    const prompt = extractionPrompt(currentDate, refs) + note;
    const resp = await callClaudeWithRetry({
      model: CLAUDE_MODEL,
      max_tokens: 8192,
      thinking: { type: 'disabled' },
      system: [{ type: 'text', text: systemPrompt(refs), cache_control: { type: 'ephemeral' } }],
      messages: [
        { role: 'user', content: [imageBlock, { type: 'text', text: prompt }] },
        { role: 'assistant', content: JSON.stringify({ tenders: collected }) },
        { role: 'user', content: REVIEW_PROMPT },
      ],
    });
    const txt = resp.content.find((c) => c.type === 'text')?.text || '';
    const reviewed = parseTendersJson(txt)?.tenders;
    if (resp.stop_reason === 'end_turn' && Array.isArray(reviewed)) {
      console.log(`[extract] ${label} review: ${collected.length} → ${reviewed.length} row(s)`);
      return reviewed;
    }
    console.warn(`[extract] ${label} review not used (stop_reason=${resp.stop_reason}, parsed=${Array.isArray(reviewed)}), keeping the first list`);
  } catch (err) {
    console.warn(`[extract] ${label} review failed (${err?.message || err}), keeping the first list`);
  }
  return collected;
}

// A NEWSPAPER-sized PDF (a broadsheet issue) cannot be read by sending it whole: the AI shrinks each page so much that small print
// (tender tables, numbers, dates) comes back wrong or even invented. So each page that looks like it holds tenders is rendered
// sharp and cut into overlapping crops, every crop is read on its own, and the rows are merged. Ordinary PDFs (A4 tender
// documents) are still sent whole, since a tender can run over several pages.
const NEWSPAPER_MIN_SIDE_PT = 900; // A4 is 595x842 pt, A3 842x1191, a broadsheet page about 990x1470
const MAX_NEWSPAPER_PAGES = 40;
const CROPS_AT_ONCE = 4;
const TENDER_WORDS = /عطاء|عطاءات|مناقص|مزايد|استئجار|تأجير|عروض|عالن|علان|tender|\bbids?\b|RFP|RFQ|auction/i; // "عالن": the text layer often scrambles "إعلان"
const CROP_NOTE =
  '\n\nThis image is a sharp crop of ONE notice (or a piece of a long one) from a newspaper page. Read only what is fully visible: if the notice is cut off by the edge of the crop so that its number, subject or table rows are incomplete, skip the incomplete part (it is read whole in another crop). ' +
  'The edges of the picture may show slivers of NEIGHBOURING ads (other frames or boxes): read ONLY the notice whose frame fills the picture and ignore everything outside that frame, including its dates, numbers and prices; never copy a value from a neighbour into a row. "publishDate": use the newspaper\'s issue date only if it is printed in this crop, otherwise leave it as an empty string.';

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

const DETECT_PROMPT = `This is ONE page of a newspaper. Find every boxed notice or advertisement on it that invites bids / tenders / offers, rents or leases property, or auctions, or announces an extension, amendment or award of one (Arabic: عطاء، مناقصة، طرح عطاء، تمديد طرح عطاء، دعوة لتقديم عروض، استئجار، تأجير، مزايدة). Include a notice if you are unsure. Do NOT include articles, company-registration, court, capital, planning or meeting notices.
Return ONLY JSON {"boxes":[{"x0":0,"y0":0,"x1":0,"y1":0,"title":"short title"}]} with integer coordinates 0-1000 relative to the image (x0,y0 top-left; x1,y1 bottom-right). Each box must contain the WHOLE notice, frame included: its heading, text and every column of any table, with a small margin all round (better a little too big than cutting a column off). {"boxes":[]} if there is none.`;

const boxArea = (r) => (r.x1 - r.x0) * (r.y1 - r.y0);
const boxInter = (a, c) => Math.max(0, Math.min(a.x1, c.x1) - Math.max(a.x0, c.x0)) * Math.max(0, Math.min(a.y1, c.y1) - Math.max(a.y0, c.y0));
const boxIou = (a, c) => { const i = boxInter(a, c); return i / (boxArea(a) + boxArea(c) - i || 1); };

/** One look at the page: boxes in 0..1000 page coordinates. */
async function detectOnce(img, n) {
  const resp = await callClaudeWithRetry({
    model: CLAUDE_MODEL,
    max_tokens: 3000,
    thinking: { type: 'disabled' },
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img.toString('base64') } }, { type: 'text', text: DETECT_PROMPT }] }],
  });
  const txt = resp.content.find((c) => c.type === 'text')?.text || '';
  const m = txt.match(/\{[\s\S]*"boxes"[\s\S]*\}/);
  let list;
  try { list = JSON.parse(m ? m[0] : txt).boxes; } catch { list = null; }
  if (!Array.isArray(list)) throw new Error(`page ${n}: the notice finder gave no usable answer`);
  const clamp = (v) => Math.max(0, Math.min(1000, Math.round(Number(v))));
  return list
    .map((b) => ({ x0: clamp(b.x0), y0: clamp(b.y0), x1: clamp(b.x1), y1: clamp(b.y1) }))
    .filter((b) => [b.x0, b.y0, b.x1, b.y1].every(Number.isFinite) && b.x1 - b.x0 >= 30 && b.y1 - b.y0 >= 20);
}

/**
 * Where the tender notices are on a page. One look misses a notice now and then (and differs from run to run), so the page is
 * looked at three times and every box any look found is kept: boxes that overlap strongly are one notice (their union is used).
 */
async function detectNoticeBoxes(pdf, n, label) {
  const img = await pdf.pageImage(n);
  const looks = await Promise.allSettled([detectOnce(img, n), detectOnce(img, n), detectOnce(img, n)]);
  const ok = looks.filter((l) => l.status === 'fulfilled').map((l) => l.value);
  if (!ok.length) throw looks[0].reason;
  const clusters = [];
  for (const b of ok.flat().sort((a, c) => boxArea(c) - boxArea(a))) {
    const hit = clusters.find((k) => boxIou(k, b) > 0.5);
    if (hit) { hit.x0 = Math.min(hit.x0, b.x0); hit.y0 = Math.min(hit.y0, b.y0); hit.x1 = Math.max(hit.x1, b.x1); hit.y1 = Math.max(hit.y1, b.y1); }
    else clusters.push({ ...b });
  }
  console.log(`[extract] ${label} p${n}: ${clusters.length} notice box(es) found (${ok.map((o) => o.length).join('/')} per look)`);
  return clusters;
}

// Small print is misread digit by digit (٣ for ٢) when a whole notice is shown at once. So the edges of a notice that has tender
// numbers are also looked at in enlarged pieces, where the digits are big, and those numbers outvote the first reading.
const STRIP_PX = 1250; // a piece of the notice, in pixels of a 5000 px wide page; shown to the AI 1.5 times bigger
const STRIP_ZOOM = 1.5;
function spans(a, b, size) { // overlapping pieces of at most `size` covering a..b
  if (b - a <= size) return [[a, b]];
  const n = Math.ceil((b - a - size * 0.2) / (size * 0.8));
  const len = (b - a + (n - 1) * size * 0.2) / n;
  return Array.from({ length: n }, (_, i) => [a + i * (len - size * 0.2), Math.min(b, a + i * (len - size * 0.2) + len)]);
}

async function zoomNumbers(pdf, n, pic, rows, label) {
  const numbered = rows.filter((r) => r.tenderNumber);
  if (!numbered.length || !pic.region) return;
  try {
    const R = pic.region;
    const unitX = 1000 / 5000;
    const unitY = 1000 / (5000 * pdf.heightPt / pdf.widthPt);
    const cols = spans(R.x0, R.x1, (STRIP_PX * unitX));
    const edge = cols.length > 2 ? [cols[0], cols[cols.length - 1]] : cols; // the number column sits at the right or the left edge
    const rowsSpan = spans(R.y0, R.y1, (2500 / STRIP_ZOOM) * unitY); // as tall as the AI can be shown after enlarging
    const boxes = [];
    for (const [ya, yb] of rowsSpan) for (const [xa, xb] of edge) boxes.push({ x0: xa, y0: ya, x1: xb, y1: yb });
    const strips = await pdf.crops(n, boxes, { margin: [0, 0], zoom: STRIP_ZOOM, minScale: 0.3 });
    const reads = await mapLimit(strips, 3, async (s) => {
      try {
        const resp = await callClaudeWithRetry({
          model: CLAUDE_MODEL, max_tokens: 700, thinking: { type: 'disabled' },
          messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: s.buf.toString('base64') } }, { type: 'text', text: 'This is an enlarged piece of a tender notice from a newspaper. List every tender NUMBER printed in this piece (the tender / RFQ reference, e.g. in a column headed "رقم العطاء" or after "رقم العطاء:"), exactly as printed. Arabic is read from the right; convert Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩) to 0-9, e.g. "ع س ش/٨٣/٢٠٢٦" → "ع س ش/83/2026". After each number, the subject printed next to it in the same row. One per line as: number | subject. If this piece prints no tender number, reply NONE.' }] }],
        });
        return (resp.content.find((c) => c.type === 'text')?.text || '').split('\n').map((l) => l.split('|')).filter((x) => x.length >= 2 && /\d/.test(x[0])).map((x) => ({ number: x[0].replace(/^[\s*•-]+/, '').trim(), subject: x.slice(1).join('|').trim() }));
      } catch { return []; }
    });
    const lines = reads.flat();
    console.log(`[extract] ${label} p${n}: ${strips.length} enlarged piece(s), ${lines.length} number line(s) read for ${numbered.length} row(s)`);
    // The enlarged pieces read the digits far better than the whole notice, but their subjects are often cut off, so the lines are
    // not matched to rows by subject. Instead: a number read at least twice in the pieces, that differs from a row's number by ONE
    // digit and is not itself that row's number, is the row's number read correctly. One-off readings never override a row.
    const digitsOf = (x) => String(x).match(/\d+/g) || [];
    const oneDigitApart = (a, b) => {
      const x = digitsOf(a), y = digitsOf(b);
      if (!x.length || x.length !== y.length || x.some((g, i) => g.length !== y[i].length)) return false;
      return [...x.join('')].filter((c, i) => c !== y.join('')[i]).length === 1;
    };
    const seenCount = new Map();
    for (const l of lines) { const k = digitsOf(l.number).join('/'); if (k) seenCount.set(k, (seenCount.get(k) || 0) + 1); }
    const setDigits = (r, key, why) => {
      const groups = key.split('/');
      let i = 0;
      const fixed = r.tenderNumber.replace(/\d+/g, () => groups[i++]); // the letters and layout stay as first read, only the digits change
      console.log(`[extract] ${label} p${n}: number ${r.tenderNumber} → ${fixed} (${why})`);
      r.tenderNumber = fixed;
    };
    // 1) a number read at least twice, one digit away from a row's number that the pieces do not confirm, is that row's real number
    for (const r of numbered) {
      const mine = digitsOf(r.tenderNumber).join('/');
      if (!mine) continue;
      const have = seenCount.get(mine) || 0;
      const fix = [...seenCount.entries()].filter(([k, c]) => c >= 2 && c > have && oneDigitApart(k, mine)).sort((a, b) => b[1] - a[1])[0];
      if (fix) setDigits(r, fix[0], `read ${fix[1]}x in enlarged pieces`);
    }
    // 1b) a number read once, one digit away from a row's number that nothing in the pieces confirms (no piece shows a number starting
    // with the row's first digits) and that no other row has, is also that row's real number
    const claimed = () => new Set(numbered.map((r) => digitsOf(r.tenderNumber).join('/')));
    for (const r of numbered) {
      const mine = digitsOf(r.tenderNumber).join('/');
      if (!mine) continue;
      const first = mine.split('/')[0];
      if (lines.some((l) => digitsOf(l.number)[0] === first)) continue; // confirmed (even by a number cut short)
      const taken = claimed();
      const fix = [...seenCount.entries()].filter(([k, c]) => !taken.has(k) && oneDigitApart(k, mine)).sort((a, b) => b[1] - a[1]);
      if (fix.length === 1) setDigits(r, fix[0][0], `read in an enlarged piece, nothing confirms the first reading`);
    }
    // 2) two tenders of one notice never share a number: the second row with a number already used takes the unused number read in the pieces
    const used = new Set();
    for (const r of numbered) {
      const mine = digitsOf(r.tenderNumber).join('/');
      if (!mine) continue;
      if (!used.has(mine)) { used.add(mine); continue; }
      const free = [...seenCount.entries()].filter(([k, c]) => c >= 2 && !used.has(k) && oneDigitApart(k, mine)).sort((a, b) => b[1] - a[1])[0];
      if (free) { setDigits(r, free[0], `the number was already taken by another row; ${free[1]}x in enlarged pieces`); used.add(free[0]); }
    }
    // 3) the letters of a number cut short by the edge of the picture ("ش/83/2026") come back from a piece that shows them whole
    for (const r of numbered) {
      const mine = digitsOf(r.tenderNumber).join('/');
      const mineKey = dupKey(r.tenderNumber);
      const whole = lines.find((l) => digitsOf(l.number).join('/') === mine && dupKey(l.number).length > mineKey.length && dupKey(l.number).includes(mineKey));
      if (whole) { console.log(`[extract] ${label} p${n}: number ${r.tenderNumber} → ${whole.number} (shown whole in an enlarged piece)`); r.tenderNumber = whole.number; }
    }
  } catch (err) {
    console.warn(`[extract] ${label} p${n}: number check skipped (${err?.message || err})`);
  }
}

/** The issue date printed in the header strip of a page (every page of a newspaper carries it), as YYYY-MM-DD, or '' if not readable. */
async function readIssueDate(pdf, n, currentDate) {
  try {
    const [strip] = await pdf.crops(n, [{ x0: 0, y0: 0, x1: 1000, y1: 60 }], { baseW: 3200, margin: [0, 0] });
    if (!strip) return '';
    const resp = await callClaudeWithRetry({
      model: CLAUDE_MODEL,
      max_tokens: 50,
      thinking: { type: 'disabled' },
      messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: strip.buf.toString('base64') } }, { type: 'text', text: 'This is the top strip of a newspaper page. Read the date of the issue printed in it (Gregorian calendar: e.g. "3 تشرين الثاني 2026" is 2026-11-03; ignore the Hijri date). Reply with ONLY the date as YYYY-MM-DD, or NONE if it is not printed in this strip.' }] }],
    });
    const d = (resp.content.find((c) => c.type === 'text')?.text || '').match(/\d{4}-\d{2}-\d{2}/)?.[0] || '';
    const gap = Math.abs(Date.parse(d) - Date.parse(currentDate)) / 86400000;
    return d && gap <= 400 ? d : '';
  } catch (err) {
    console.warn('[extract] issue date not read: ' + (err?.message || err));
    return '';
  }
}

async function extractNewspaperPdf(pdf, currentDate, label, refs) {
  const total = Math.min(pdf.pages, MAX_NEWSPAPER_PAGES);
  const pages = [];
  for (let n = 1; n <= total; n++) {
    const text = await pdf.text(n).catch(() => '');
    if (text.length >= 300 && !TENDER_WORDS.test(text)) continue; // a page of plain articles; a page with almost no text layer is a scan, always read
    pages.push(n);
  }
  // 1) where are the notices on each page (a failure falls back to cutting the page into overlapping squares)
  const found = await mapLimit(pages, CROPS_AT_ONCE, async (n) => {
    try { return { n, boxes: await detectNoticeBoxes(pdf, n, label) }; }
    catch (err) {
      if (isAiAccessProblem(err)) throw err; // no credit / wrong key: the squares would fail the same way, and cost a hundred calls
      console.warn(`[extract] ${label} p${n}: ${err?.message || err}, reading the whole page in squares instead`);
      return { n, boxes: null };
    }
  });
  // 2) a sharp picture of each notice (one page at a time: a page is rendered at about 5000 px wide)
  const crops = [];
  for (const { n, boxes } of found) {
    if (boxes && !boxes.length) continue;
    const pics = boxes
      ? (await pdf.crops(n, boxes)).map((c, k) => ({ n, k, buf: c.buf, region: c.region }))
      : (await pdf.tiles(n)).filter((t) => t.ink >= 0.02).map((t, k) => ({ n, k, buf: t.buf }));
    crops.push(...pics);
  }
  console.log(`[extract] ${label}: newspaper PDF, ${total} pages, ${pages.length} with possible tenders, ${crops.length} picture(s) to read`);
  const issueDate = await readIssueDate(pdf, pages.find((n) => n > 1) || 1, currentDate);
  // 3) read every picture, then read its tender numbers again enlarged
  const results = await mapLimit(crops, CROPS_AT_ONCE, async (c) => {
    try {
      const picRows = await extractImageTenders('image/jpeg', c.buf, currentDate, `${label} p${c.n}.${c.k + 1}`, refs, CROP_NOTE);
      await zoomNumbers(pdf, c.n, c, picRows, label);
      return { rows: picRows };
    } catch (err) { return { err }; }
  });
  let rows = results.flatMap((r) => r.rows || []);
  if (!rows.length) {
    const real = results.find((r) => r.err && !/no tender notice was found/.test(r.err.message));
    if (real) throw real.err;
    throw new Error('no tender notice was found in this file (the AI read it and found none). If you can see one, upload just that page or a clearer image.');
  }
  rows = mergeDuplicateRows(rows.filter((r) => !isUnclearRow(r)));
  // the issue date is printed once, in a page header, so most pictures do not carry it: it is read from the header and given to every row
  const known = rows.map((r) => (r.publishDate || '').trim()).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d !== currentDate);
  const issue = issueDate || [...new Set(known)].sort((a, b) => known.filter((d) => d === b).length - known.filter((d) => d === a).length)[0];
  if (issue) for (const r of rows) r.publishDate = issue;
  console.log(`[extract] ${label}: ${rows.length} tender(s) from ${crops.length} picture(s)${issue ? `, issue date ${issue}` : ''}`);
  return rows;
}

async function extractFileTenders(mediaType, buffer, currentDate, label, refs) {
  if (mediaType !== 'application/pdf') return extractImageTenders(mediaType, buffer, currentDate, label, refs);
  let pdf = null;
  try { pdf = await openPdf(buffer); } catch (err) { console.warn(`[extract] ${label}: could not open the PDF page by page (${err?.message || err}), sending it whole`); }
  if (!pdf) return extractImageTenders(mediaType, buffer, currentDate, label, refs);
  try {
    if (Math.min(pdf.widthPt, pdf.heightPt) < NEWSPAPER_MIN_SIDE_PT) return await extractImageTenders(mediaType, buffer, currentDate, label, refs);
    return await extractNewspaperPdf(pdf, currentDate, label, refs);
  } finally {
    await pdf.close();
  }
}

app.post('/api/extract-tenders', requireRole('editor'), upload.array('images'), async (request, response) => {
  if (!request.files || request.files.length === 0)
    return response.status(400).json({ error: 'Please choose at least one file first' });

  const accepted = [...IMAGE_TYPES, 'application/pdf', DOCX_TYPE, 'text/plain'];
  const bad = request.files.find((f) => !accepted.includes(f.mimetype));
  if (bad)
    return response.status(400).json({
      error:
        bad.mimetype === 'application/msword'
          ? 'Old .doc files are not supported, save as PDF or .docx and re-upload'
          : `Unsupported file "${bad.originalname}". Use an image (JPG/PNG/WEBP), PDF, .docx, or .txt`,
    });

  // `country` is used to build a filesystem path, must be a plain 2-letter code.
  const countryCode = (request.body.country || 'JO').toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode))
    return response.status(400).json({ error: 'Please choose a country first' });
  if (!mayUseCountry(request.user, countryCode))
    return response.status(403).json({ error: 'Your account does not have access to that country. Ask an administrator to add it.' });
  const sourceId = request.body.sourceId ? parseInt(request.body.sourceId, 10) : null;
  const currentDate = todayISO();
  const many = request.files.length > 1;

  const countryDir = path.join(dataBaseDir, countryCode, 'tenders');
  fs.mkdirSync(countryDir, { recursive: true });

  // Persist every file up front so nothing is lost even if extraction fails.
  const jobs = request.files.map((file, i) => {
    const ext = EXT_BY_TYPE[file.mimetype] || 'bin';
    const fileName = `${Date.now()}_${i}.${ext}`;
    fs.writeFileSync(path.join(countryDir, fileName), file.buffer);
    return { i, file, attachmentUrl: `/data/${countryCode}/tenders/${fileName}` };
  });

  const allExtractedTenders = [];
  const errors = [];
  const refs = await loadRefs(await getConnection());

  // Process images with a small concurrency pool (bulk uploads).
  let cursor = 0;
  const worker = async () => {
    while (cursor < jobs.length) {
      const job = jobs[cursor++];
      const label = many ? `image ${job.i + 1}/${jobs.length}` : 'image';
      try {
        const rows = await extractFileTenders(job.file.mimetype, job.file.buffer, currentDate, label, refs);
        for (const raw of rows) {
          const t = normaliseTender(raw, currentDate);
          t.attachment = job.attachmentUrl;
          // The uploaded file is also an attachment of every tender found in it, so it
          // shows in the Attachments list and travels with the approved tender.
          t.attachmentUrls = [job.attachmentUrl];
          t.country = countryCode;
          t.sourceId = sourceId;
          applyRefs(refs, t); // publisher / ad type / categories -> live ids
          t.fileIndex = job.i;
          allExtractedTenders.push(t);
        }
      } catch (err) {
        const detail = err?.error?.error?.message || err?.message || String(err);
        console.error(`[extract] ${label} failed: ${detail}`);
        errors.push({ fileIndex: job.i, image: job.i + 1, error: detail });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, worker));

  allExtractedTenders.sort((a, b) => a.fileIndex - b.fileIndex);

  if (!allExtractedTenders.length) {
    const msg =
      errors.map((e) => (many ? `image ${e.image}: ${e.error}` : e.error)).join('; ') ||
      'no tenders could be extracted';
    return response.status(502).json({ error: `Extraction failed: ${msg}`, errors });
  }

  return response.json({ tenders: allExtractedTenders, errors });
});

// Extract tenders from a portal URL (jafdop, university SharePoint pages, …).
// Returns the same { tenders, errors } contract as /api/extract-tenders, so the
// frontend reuses the review + save flow.
//
// Shares scrape_url_state with the scheduled scraper (lib/url-state.mjs): if
// the page's content is byte-identical to the last time THIS url was
// successfully checked, via this endpoint or the scheduled job, either one -
// it's skipped without a Claude call. This is what makes re-uploading the same
// bookmarks file (or re-running "Import from URL" on a link you already did)
// not silently redo work you already have.
// Tell the frontend which of these links have been checked before (and when),
// so a re-loaded bookmarks queue can show that and let the user pick a
// starting point instead of blindly re-walking links they already did.
app.post('/api/url-state/check', async (req, res) => {
  const urls = Array.isArray(req.body?.urls) ? req.body.urls.filter((u) => typeof u === 'string').slice(0, 20000) : [];
  if (!urls.length) return res.json({});
  try {
    const conn = await getConnection();
    res.json(await getUrlStates(conn, urls));
  } catch (err) {
    console.error('Error checking url state', err);
    res.status(500).json({ error: 'Failed to check link history' });
  }
});

// Bookmark-batch queue (URL tab), saved per country so it survives a reload.
// No link cap in the UI; this only refuses to persist something absurdly large.
app.get('/api/bookmark-queue', async (req, res) => {
  const country = String(req.query.country || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) return res.status(400).json({ error: 'Please choose a country first' });
  try {
    const conn = await getConnection();
    const r = await conn.request().input('c', sql.NVarChar(10), country)
      .query('SELECT items_json FROM bookmark_queue WHERE country_code = @c');
    let items = [];
    try { items = JSON.parse(r.recordset[0]?.items_json || '[]'); } catch { items = []; }
    // a link saved as "running" (the page was closed / restarted mid-run) is not running any more, it is waiting again
    res.json({ items: Array.isArray(items) ? items.map((it) => (it?.status === 'running' ? { ...it, status: 'pending' } : it)) : [] });
  } catch (err) {
    console.error('Error loading bookmark queue', err);
    res.status(500).json({ error: 'Failed to load saved bookmarks' });
  }
});

app.put('/api/bookmark-queue', requireRole('editor'), async (req, res) => {
  const country = String(req.body?.country || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) return res.status(400).json({ error: 'Please choose a country first' });
  const items = Array.isArray(req.body?.items) ? req.body.items.map((it) => (it?.status === 'running' ? { ...it, status: 'pending' } : it)) : null;
  if (!items) return res.status(400).json({ error: 'Something was missing from that request. Refresh the page and try again' });
  if (items.length > 20000) return res.status(400).json({ error: 'That is too many links at once. The limit is 20,000' });
  try {
    const conn = await getConnection();
    await conn.request()
      .input('c', sql.NVarChar(10), country)
      .input('j', sql.NVarChar(sql.MAX), JSON.stringify(items))
      .query(`
        MERGE bookmark_queue AS tgt
        USING (SELECT @c AS country_code) AS src ON tgt.country_code = src.country_code
        WHEN MATCHED THEN UPDATE SET items_json = @j, updated_at = GETDATE()
        WHEN NOT MATCHED THEN INSERT (country_code, items_json) VALUES (@c, @j);`);
    res.json({ ok: true });
  } catch (err) {
    console.error('Error saving bookmark queue', err);
    res.status(500).json({ error: 'Failed to save bookmarks' });
  }
});

// Links from an uploaded file of almost any type (bookmarks HTML, CSV, Excel, Word, PDF, text…).
// The file is only read for http(s) links and is never stored.
const LINK_FILE_PROBLEMS = {
  empty: 'The file is empty.',
  image: 'This is a picture, not a document with links.',
  media: 'Audio and video files cannot contain links to import.',
  executable: 'Programs cannot be imported.',
  archive: 'Archives are not supported, open it and load the file inside.',
  encrypted: 'The file is password-protected.',
  corrupt: 'The file looks damaged and could not be opened.',
  unsupported: 'This file type is not supported.',
  no_links: 'No web links found in the file.',
};
app.post(
  '/api/extract-links',
  requireRole('editor'),
  (req, res, next) =>
    upload.single('file')(req, res, (err) => {
      if (!err) return next();
      const tooBig = err.code === 'LIMIT_FILE_SIZE';
      res.status(tooBig ? 413 : 400).json({ code: tooBig ? 'too_large' : 'upload', error: tooBig ? 'The file is over 20 MB.' : 'The upload failed.' });
    }),
  (req, res) => {
    if (!req.file) return res.status(400).json({ code: 'no_file', error: 'Choose a file first.' });
    try {
      const { links, kind, problem } = inspectFile(req.file.buffer, req.file.originalname || '');
      if (problem) return res.status(422).json({ code: problem, error: LINK_FILE_PROBLEMS[problem] || 'Could not read that file.' });
      res.json({ links, kind });
    } catch (err) {
      console.error('Error reading links from file', err);
      res.status(422).json({ code: 'corrupt', error: LINK_FILE_PROBLEMS.corrupt });
    }
  },
);

// Recent bookmark files, the last RECENT_FILES uploads PER COUNTRY (name + links), shared by every user.
// The country rides in the stored name ("JO::file.csv") so no table change is needed, an existing
// database (or a DB account that may not ALTER tables) works as-is. Rows without the prefix predate this.
const RECENT_FILES = 10;
const countryParam = (v) => { const c = String(v || '').toUpperCase(); return /^[A-Z]{2}$/.test(c) ? c : ''; };
app.get('/api/bookmark-files', async (req, res) => {
  const country = countryParam(req.query.country);
  if (!country) return res.status(400).json({ error: 'Please choose a country first' });
  try {
    const conn = await getConnection();
    // Pinned files (name starts with "*", a character no file name can contain) are always listed, first, and never trimmed.
    const r = await conn.request().input('p', sql.NVarChar(20), `${country}::%`).input('pin', sql.NVarChar(20), `${country}::*%`).query(
      `SELECT id, name, links_json, created_at FROM bookmark_files
        WHERE name LIKE @p AND (name LIKE @pin OR id IN (SELECT TOP (${RECENT_FILES}) id FROM bookmark_files WHERE name LIKE @p AND name NOT LIKE @pin ORDER BY id DESC))
        ORDER BY CASE WHEN name LIKE @pin THEN 0 ELSE 1 END, id DESC`);
    res.json({
      files: r.recordset.map((f) => {
        let links = [];
        try { links = JSON.parse(f.links_json); } catch { /* corrupt row → empty */ }
        const rest = f.name.slice(country.length + 2);
        const pinned = rest.startsWith('*');
        return { id: f.id, name: pinned ? rest.slice(1) : rest, pinned, createdAt: f.created_at, links: Array.isArray(links) ? links : [] };
      }),
    });
  } catch (err) {
    console.error('Error listing bookmark files', err);
    res.status(500).json({ error: 'Failed to load recent files' });
  }
});

app.post('/api/bookmark-files', requireRole('editor'), async (req, res) => {
  const name = String(req.body?.name || '').trim().slice(0, 200);
  const country = countryParam(req.body?.country);
  const links = Array.isArray(req.body?.links)
    ? req.body.links.filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u)).slice(0, 20000)
    : [];
  if (!name || !country || !links.length) return res.status(400).json({ error: 'Something was missing from that request. Refresh the page and try again' });
  try {
    const conn = await getConnection();
    const plain = `${country}::${name.slice(0, 190)}`;
    const rq = conn.request().input('n', sql.NVarChar(200), plain).input('pn', sql.NVarChar(200), `${country}::*${name.slice(0, 190)}`).input('p', sql.NVarChar(20), `${country}::%`).input('pin', sql.NVarChar(20), `${country}::*%`).input('j', sql.NVarChar(sql.MAX), JSON.stringify(links));
    // Same name replaces the old copy (re-uploading a re-exported file) and stays pinned if it was; then trim the
    // UNPINNED files of this country to the newest N.
    await rq.query(`
      DECLARE @was_pinned INT = (SELECT COUNT(*) FROM bookmark_files WHERE name = @pn);
      DELETE FROM bookmark_files WHERE name IN (@n, @pn);
      INSERT INTO bookmark_files (name, links_json) VALUES (CASE WHEN @was_pinned > 0 THEN @pn ELSE @n END, @j);
      DELETE FROM bookmark_files WHERE name LIKE @p AND name NOT LIKE @pin AND id NOT IN (SELECT TOP (${RECENT_FILES}) id FROM bookmark_files WHERE name LIKE @p AND name NOT LIKE @pin ORDER BY id DESC);`);
    res.json({ ok: true });
  } catch (err) {
    console.error('Error saving bookmark file', err);
    res.status(500).json({ error: 'Failed to save recent file' });
  }
});

// Pin / unpin a recent file: pinned files stay in the list instead of being pushed out by newer uploads.
app.patch('/api/bookmark-files/:id/pin', requireRole('editor'), async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'That item could not be found. Refresh the page and try again' });
  try {
    const conn = await getConnection();
    const row = (await conn.request().input('id', sql.Int, id).query('SELECT name FROM bookmark_files WHERE id = @id')).recordset[0];
    if (!row) return res.status(404).json({ error: 'That file no longer exists. Refresh the page and try again' });
    const m = /^([A-Z]{2})::(\*?)(.*)$/s.exec(row.name);
    if (!m) return res.status(400).json({ error: 'This older file is not tied to a country, so it cannot be pinned. Load the file again first' });
    const next = `${m[1]}::${req.body?.pinned ? '*' : ''}${m[3]}`;
    await conn.request().input('id', sql.Int, id).input('n', sql.NVarChar(200), next).query(
      'DELETE FROM bookmark_files WHERE name = @n AND id <> @id; UPDATE bookmark_files SET name = @n WHERE id = @id;');
    res.json({ ok: true });
  } catch (err) {
    console.error('Error pinning bookmark file', err);
    res.status(500).json({ error: 'Failed to pin the file' });
  }
});

// Remove a file from the recent list.
app.delete('/api/bookmark-files/:id', requireRole('editor'), async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'That item could not be found. Refresh the page and try again' });
  try {
    const conn = await getConnection();
    await conn.request().input('id', sql.Int, id).query('DELETE FROM bookmark_files WHERE id = @id');
    res.json({ ok: true });
  } catch (err) {
    console.error('Error deleting bookmark file', err);
    res.status(500).json({ error: 'Failed to remove the file' });
  }
});

// Run logs (server/lib/run-log.mjs): every scheduled scrape and every UI batch
// writes a text file under LOG_DIR; files older than LOG_RETENTION_DAYS are purged.
app.get('/api/run-logs', requireRole('admin'), (req, res) => res.json({ retentionDays: LOG_RETENTION_DAYS, logs: listLogs() }));
app.get('/api/run-logs/:name', requireRole('admin'), (req, res) => {
  const p = logPath(req.params.name);
  if (!p) return res.status(404).json({ error: 'That log file no longer exists' });
  if (req.query.view) { // the same file as text, to read in the page: the last 1.5 MB is plenty
    const buf = fs.readFileSync(p);
    const cut = buf.length > 1_500_000;
    return res.type('text/plain; charset=utf-8').send((cut ? '… (earlier lines left out, download the file for all of it)\n' : '') + buf.subarray(Math.max(0, buf.length - 1_500_000)).toString('utf8'));
  }
  res.download(p, req.params.name); // attachment, so the browser saves it
});

// ── Flagged cases: tenders people reported as pulled wrong, each pointing at the log of the run that pulled it ─────────────
const FLAG_REASONS = ['wrong_data', 'not_a_tender', 'duplicate', 'missed_tender', 'wrong_date', 'wrong_attachment', 'other'];
// Flagged cases need the tender_flags table. Check again right now (the SQL may just have been run), and for an admin say WHY it is off.
const flagsOff = async (req, res) => {
  await retryOptionalSchema(await getConnection(), 0);
  if (hasFlags()) return false;
  const why = req.user?.role === 'admin' ? optionalSchemaError() : '';
  res.status(503).json({ error: 'Flagged cases are not switched on in the database yet. Ask your administrator to finish the update' + (why ? ` (database says: ${why})` : '') });
  return true;
};
app.post('/api/tender-flags', requireRole('editor'), async (req, res) => {
  if (await flagsOff(req, res)) return;
  try {
    const id = Number(req.body?.tenderId);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ error: 'Choose a saved tender to report' });
    const reason = FLAG_REASONS.includes(req.body?.reason) ? req.body.reason : 'other';
    const note = String(req.body?.note || '').slice(0, 2000);
    const conn = await getConnection();
    if (!(await rowCountryOk(req, conn, 'tenders', 'country_code', id))) return res.status(403).json(NO_COUNTRY_ACCESS);
    const r = await conn.request().input('id', sql.Int, id).query('SELECT * FROM tenders WHERE id = @id');
    const row = r.recordset[0];
    if (!row) return res.status(404).json({ error: 'That tender no longer exists' });
    const t = mapTenderRow(row);
    const pulled = { tenderNumber: t.tenderNumber, tndrNameAr: t.tndrNameAr, tndrNameEn: t.tndrNameEn, entityName: t.entityName, publishDate: t.publishDate, deadline: t.deadline, tenderPrice: t.tenderPrice, noticeType: t.noticeType, attachmentUrls: t.attachmentUrls };
    const out = await conn.request()
      .input('tid', sql.Int, id).input('reason', sql.NVarChar(40), reason).input('note', sql.NVarChar(sql.MAX), note)
      .input('by', sql.NVarChar(50), String(req.user.username).slice(0, 50)).input('cc', sql.NVarChar(10), t.country)
      .input('num', sql.NVarChar(100), t.tenderNumber).input('title', sql.NVarChar(500), (t.tndrNameEn || t.tndrNameAr || '').slice(0, 500))
      .input('url', sql.NVarChar(1000), t.sourceUrl).input('log', sql.NVarChar(200), t.runLog).input('dates', sql.NVarChar(60), t.runDates)
      .input('snap', sql.NVarChar(sql.MAX), JSON.stringify(pulled))
      .query(`INSERT INTO tender_flags (tender_id, reason, note, flagged_by, country_code, tender_number, title, source_url, run_log, run_dates, snapshot)
              OUTPUT INSERTED.id VALUES (@tid, @reason, @note, @by, @cc, @num, @title, @url, @log, @dates, @snap)`);
    res.status(201).json({ id: Number(out.recordset[0].id) });
  } catch (err) {
    console.error('Error flagging tender', err);
    res.status(500).json({ error: 'Could not save the report' });
  }
});
app.get('/api/tender-flags', requireRole('admin'), async (req, res) => {
  if (await flagsOff(req, res)) return;
  try {
    const status = ['open', 'resolved'].includes(req.query.status) ? req.query.status : 'all';
    const conn = await getConnection();
    const r = await conn.request().input('st', sql.NVarChar(10), status).query(
      `SELECT f.*, CASE WHEN t.id IS NULL THEN 0 ELSE 1 END AS tender_exists
       FROM tender_flags f LEFT JOIN tenders t ON t.id = f.tender_id
       WHERE @st = 'all' OR f.status = @st ORDER BY f.flagged_at DESC`);
    const day = (d) => (d && new Date(d).getFullYear() > 1900 ? new Date(d).toISOString() : '');
    res.json({ flags: r.recordset.map((f) => {
      let pulled = {};
      try { pulled = JSON.parse(f.snapshot || '{}'); } catch { /* keep empty */ }
      return { id: Number(f.id), tenderId: Number(f.tender_id), tenderExists: !!f.tender_exists, reason: f.reason, note: f.note, flaggedBy: f.flagged_by, flaggedAt: day(f.flagged_at), status: f.status, resolvedBy: f.resolved_by, resolvedAt: day(f.resolved_at), country: f.country_code, tenderNumber: f.tender_number, title: f.title, sourceUrl: f.source_url, runLog: f.run_log, runDates: f.run_dates, logExists: !!logPath(f.run_log), pulled };
    }) });
  } catch (err) {
    console.error('Error listing flags', err);
    res.status(500).json({ error: 'Could not load the flagged cases' });
  }
});
app.patch('/api/tender-flags/:id', requireRole('admin'), async (req, res) => {
  if (!['open', 'resolved'].includes(req.body?.status)) return res.status(400).json({ error: 'Status must be open or resolved' });
  const conn = await getConnection();
  await conn.request().input('id', sql.Int, Number(req.params.id)).input('st', sql.NVarChar(10), req.body.status)
    .input('by', sql.NVarChar(50), req.body.status === 'resolved' ? req.user.username : '')
    .query("UPDATE tender_flags SET status = @st, resolved_by = @by, resolved_at = CASE WHEN @st = 'resolved' THEN GETDATE() ELSE '1900-01-01' END WHERE id = @id");
  res.json({ ok: true });
});
app.delete('/api/tender-flags/:id', requireRole('admin'), async (req, res) => {
  const conn = await getConnection();
  await conn.request().input('id', sql.Int, Number(req.params.id)).query('DELETE FROM tender_flags WHERE id = @id');
  res.json({ ok: true });
});

// ── Update the server from the website (git pull; the repo's post-merge hook installs, rebuilds and restarts) ────────────────
app.get('/api/admin/update', requireRole('admin'), async (req, res) => res.json(await updateStatus({ check: !!req.query.check })));
app.post('/api/admin/update', requireRole('admin'), async (req, res) => {
  console.log(`[update] started by ${req.user.username}`);
  const out = await startUpdate(req.user.username);
  res.status(out.error ? 409 : 202).json(out);
});
app.post('/api/run-logs/summary', requireRole('editor'), (req, res) => {
  const { runId, summary } = req.body || {};
  if (typeof runId !== 'string' || !runId || !summary || typeof summary !== 'object') return res.status(400).json({ error: 'Something was missing from that request. Refresh the page and try again' });
  res.json({ name: saveRunSummary(runId, summary) });
});

// Facebook / Instagram accounts used to get past login walls (admin only). Passwords are
// write-only: no route ever returns them. See server/lib/social.mjs.
const socialPlatformOr404 = (req, res) => {
  const p = String(req.params.platform || '').toLowerCase();
  if (!SOCIAL_PLATFORMS[p]) { res.status(404).json({ error: 'That social platform is not supported' }); return null; }
  return p;
};
app.get('/api/social', requireRole('admin'), (req, res) => res.json(socialStatus()));
app.put('/api/social/:platform', requireRole('admin'), (req, res) => {
  const p = socialPlatformOr404(req, res);
  if (!p) return;
  if (!socialKeyConfigured()) return res.status(400).json({ error: 'Saving social accounts is not set up yet. Ask your administrator to finish the setup' });
  try {
    setSocialCredentials(p, req.body?.username, req.body?.password);
    res.json(socialStatus());
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.post('/api/social/:platform/test', requireRole('admin'), async (req, res) => {
  const p = socialPlatformOr404(req, res);
  if (!p) return;
  try {
    const status = await testSocialLogin(p, (lvl, msg) => console.log(`[social:${p}] ${lvl} ${msg}`));
    res.json({ status, ...socialStatus() });
  } catch (err) {
    console.error('[social] test login failed:', err);
    res.status(500).json({ error: 'The test sign-in did not work. Check the username and password and try again. If it keeps failing, tell your administrator' });
  }
});
app.post('/api/social/:platform/cookies', requireRole('admin'), (req, res) => {
  const p = socialPlatformOr404(req, res);
  if (!p) return;
  try {
    importSessionCookies(p, req.body?.cookies);
    res.json(socialStatus());
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.post('/api/social/:platform/code', requireRole('admin'), async (req, res) => {
  const p = socialPlatformOr404(req, res);
  if (!p) return;
  try {
    const status = await submitSocialCode(p, req.body?.code, (lvl, msg) => console.log(`[social:${p}] ${lvl} ${msg}`));
    res.json({ status, ...socialStatus() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
app.delete('/api/social/:platform', requireRole('admin'), (req, res) => {
  const p = socialPlatformOr404(req, res);
  if (!p) return;
  deleteSocialAccount(p);
  res.json(socialStatus());
});

// Stop: cancel a link by the id the page gave it (works even when a proxy hides the closed connection).
app.post('/api/extract-tender-url/cancel', requireRole('editor'), (req, res) => {
  res.json({ ok: true, cancelled: cancelJob(req.body?.jobId) });
});

app.post('/api/extract-tender-url', requireRole('editor'), async (req, res) => {
  const { url, country, sourceId, sinceDate, untilDate, runId, force } = req.body || {};
  const jobId = typeof req.body?.jobId === 'string' ? req.body.jobId.slice(0, 80) : '';
  const dayOk = (d) => (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined);
  if (!url || !/^https?:\/\//i.test(url))
    return res.status(400).json({ error: 'Please enter a full web link that starts with http:// or https://' });
  // One file per UI batch (the browser sends the same runId for every link of a run);
  // a lone import without a runId gets its own file.
  const runLog = openRunLog('batch', typeof runId === 'string' ? runId : '');
  // remember the last thing the page was doing, so a link that runs out of time says WHERE in the run log
  let lastStep = '';
  const log = Object.assign((...a) => { lastStep = String(a[1] ?? '').slice(0, 220); return runLog(...a); }, runLog);
  const t0 = Date.now();
  // Stop pressed / tab closed: the response socket closes before we have answered, cancel the browser and Claude work.
  const cancel = new AbortController();
  res.on('close', () => { if (!res.writableFinished) cancel.abort(); finishJob(jobId); });
  registerJob(jobId, cancel);
  // A link must ANSWER before the website in front of the app (IIS) gives up on the request (about 2 minutes), otherwise the
  // person sees a bare "something went wrong" and the work is thrown away anyway. At the budget we answer plainly,
  // flagged for a second look on its own, and stop the work.
  let timedOut = false;
  let lastOut = null; // the latest attempt that found nothing: if time runs out, its REAL reason is reported, not a generic one
  const budgetTimer = setTimeout(() => {
    timedOut = true;
    log('WARN', `${url} → no answer within ${linkBudgetMs() / 1000}s, answering and stopping. Last step: ${lastStep || 'before the page opened (waiting for a free slot?)'}`);
    if (!res.headersSent) {
      const base = lastOut || { tenders: [], errors: [{ url, error: 'The website took too long to answer. Try again later.' }] };
      res.status(200).json({ ...base, retryable: true });
    }
    cancel.abort();
  }, linkBudgetMs());
  try {
    const conn = await getConnection();
    let priorHash = force ? '' : await getPriorHash(conn, url);
    // "unchanged since last visit" only makes sense while the tenders from that visit are still on file. If they were
    // deleted (or never saved), read the page again.
    if (priorHash && !(await haveTendersFromSite(conn, url))) {
      log('INFO', 'the page looks unchanged, but no tenders from this website are on file any more, reading it again');
      priorHash = '';
    }
    const refs = await loadRefs(conn);
    let rootHash = '';
    // Wait for a turn: this website first (be polite to it), then an overall slot, then enough free memory.
    const releaseHost = socialPlatform(url) ? () => {} : await HOST_SLOTS.acquire(hostOf(url), cancel.signal); // social links have their own limit
    let releaseSlot = null;
    let out;
    try {
      releaseSlot = await LINK_SLOTS.acquire(cancel.signal);
      await waitForMemory(cancel.signal);
      // Up to 3 tries. A slow page / reset connection / busy site is retried after a pause; a page that comes back
      // EMPTY with no reason is looked at once more before it is believed (an overloaded machine can load half a page).
      let target = url; // the link actually opened; becomes the tidy form if the original looks broken
      const triedTargets = new Set([url]);
      for (let attempt = 1; ; attempt++) {
        let thrown = null;
        try {
          out = await extractTenderFromUrl(target, gatedClaude, CLAUDE_MODEL, {
            refs,
            fallbackCountry: country ? String(country).toUpperCase() : undefined,
            sinceDate: dayOk(sinceDate),
            untilDate: dayOk(untilDate),
            priorHash,
            onRootHash: (h) => { rootHash = h; },
            signal: cancel.signal,
            log,
            deadlineAt: t0 + linkBudgetMs() * 0.7, // after this, no new pages are opened; what was read is kept and returned
            // undated tenders get their PDF read BEFORE the date filter (see extract-url.mjs)
            enrichTender: (t) => processTenderFiles(t, { country: country || t.country, anthropic: gatedClaude, model: CLAUDE_MODEL, enrich: PDF_ENRICH, log }),
          });
        } catch (err) {
          if (cancel.signal.aborted) throw err;
          thrown = err;
        }
        const noResult = !thrown && !out.tenders?.length && !out.skipped && !out.unchanged;
        const transient = thrown ? isTransient(thrown.message) : noResult && out.errors?.length > 0 && out.errors.every((e) => isTransient(e.error));
        const emptyNoReason = noResult && !out.errors?.length;
        if (noResult) lastOut = out;
        const roomForAnotherTry = Date.now() - t0 < linkBudgetMs() * 0.45; // a retry that cannot finish in time only hides the real reason
        // "broken link" (dead address, 404, could not be read): before giving up, try the tidy form of the address
        // once (a CSV leftover such as ",Facebook,https://rss.app/..." or a trailing slash is the usual cause)
        const looksBroken = noResult && out.errors?.length > 0 && out.errors.every((e) => /does not exist|dead|mistyped|could not be read|did not open/i.test(String(e.error)));
        if (looksBroken) {
          // the tidy form first; if the address simply does not exist, the same address with / without "www." as well
          const dnsDead = out.errors.every((e) => /does not exist|dead|mistyped/i.test(String(e.error)));
          const tidy = repairUrl(target);
          const next = [tidy, dnsDead ? alternateWww(tidy) : ''].find((c) => c && !triedTargets.has(c));
          if (next) {
            log('INFO', `${target} looks broken, trying ${next}`);
            triedTargets.add(next);
            target = next;
            continue;
          }
        }
        if (attempt < 3 && roomForAnotherTry && (transient || (emptyNoReason && attempt < 2))) {
          const wait = 3000 * attempt * attempt;
          log('WARN', `${url} → ${thrown ? thrown.message : transient ? out.errors.map((e) => e.error).join('; ') : 'came back empty'}; trying again in ${wait / 1000}s (attempt ${attempt + 1} of 3)`);
          await sleep(wait, cancel.signal);
          continue;
        }
        if (thrown) throw thrown;
        out.attempts = attempt;
        if (transient) out.retryable = true;      // still failing for a passing reason: the page re-checks it alone later
        if (emptyNoReason) { out.suspectEmpty = true; out.error = 'No tenders were found on this page'; }
        break;
      }
    } finally {
      releaseSlot?.();
      releaseHost();
    }
    if (cancel.signal.aborted) { log('STOP', `${url} → cancelled by the user after ${((Date.now() - t0) / 1000).toFixed(1)}s`); return; }
    for (const t of out.tenders) {
      if (country) t.country = String(country).toUpperCase();
      if (sourceId) t.sourceId = parseInt(sourceId, 10);
      applyRefs(refs, t);
      t.runLog = runLog.fileName; // lets a flagged tender point at the log of the run that pulled it
      t.runDates = dayOk(sinceDate) || dayOk(untilDate) ? `${dayOk(sinceDate) || ''} → ${dayOk(untilDate) || ''}` : '';
    }
    // Copy each tender's documents/images onto this server (always); reading the
    // PDF with Claude to fill blanks stays behind SCRAPE_FETCH_PDFS (costs a call).
    // Copying documents is the last step; give it only the time that is left, and keep the tenders if it runs out.
    const timeLeft = linkBudgetMs() - (Date.now() - t0) - 8000;
    if (timeLeft > 3000) {
      await Promise.race([
        processAllTenderFiles(out.tenders, { anthropic: gatedClaude, model: CLAUDE_MODEL, enrich: PDF_ENRICH, log }),
        sleep(timeLeft, cancel.signal).catch(() => {}),
      ]);
    } else log('WARN', `${url} → no time left to copy documents, tenders returned with their original document links`);
    // Remember the page only when it actually produced tenders (or was already
    // known unchanged). Hashing a page that yielded nothing / was date-filtered
    // would make every re-run say "unchanged, skipped" and hide a real failure.
    if (rootHash && (out.tenders.length || out.unchanged)) await saveUrlState(conn, url, rootHash, out.unchanged ? 'unchanged' : 'ok');
    log('DONE', `${url} → ${out.tenders.length} tender(s)${out.unchanged ? ' (unchanged)' : ''}${out.skipped ? ` (skipped: ${out.message})` : ''}${out.errors?.length ? ` · errors: ${out.errors.map((e) => e.error).join('; ')}` : ''} · ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    // skipped/unchanged (nothing new) is a normal 200 outcome, not an error.
    // (an empty page is answered 200 with an explanation, not 502: some proxies replace a 502 body with their own page)
    res.status(out.tenders.length || out.skipped || out.unchanged || out.suspectEmpty ? 200 : 502).json(out);
  } catch (err) {
    // A cancelled link is not a failure: don't log it as an error or count it against the page.
    if (cancel.signal.aborted) { log('STOP', `${url} → ${timedOut ? 'stopped at the time budget' : 'cancelled by the user'}`); return; }
    console.error('[extract-url] failed:', err);
    log('FATAL', `${url} → ${err.stack || err.message}`);
    const conn = await getConnection().catch(() => null);
    if (conn) await bumpFail(conn, url).catch(() => {});
    // an AI key / credit problem hits EVERY link the same way: flag it so the page stops the run and says why
    if (!res.headersSent) res.status(500).json({ error: categorizeError(err), ...(isAiAccessProblem(err) ? { fatal: 'ai' } : {}) });
  } finally {
    clearTimeout(budgetTimer);
  }
});

// Translate a single field (used by the "Translate → عربي" button on English-only tenders).
app.post('/api/translate', requireRole('editor'), async (req, res) => {
  const { text: src, to } = req.body || {};
  if (!src || !src.trim()) return res.json({ text: '' });
  try {
    const { resp: r, model: usedModel } = await createText({
      model: CLAUDE_MODEL,
      max_tokens: 1024,
      system:
        `Translate the user's text into ${to === 'en' ? 'clear professional English' : 'Modern Standard Arabic'}. ` +
        'It is a government tender field. Reply with ONLY the translation, no quotes, no notes, no transliteration.',
      messages: [{ role: 'user', content: src.slice(0, 4000) }],
    }, undefined, (p) => callClaudeWithRetry(p, 3, 'translate'), CLAUDE_MODEL);
    if (usedModel !== CLAUDE_MODEL) logUsage('translate', usedModel, r.usage); // callClaudeWithRetry logs the Claude case itself
    res.json({ text: r.content.find((c) => c.type === 'text')?.text?.trim() || '' });
  } catch (err) {
    console.error('[translate] failed:', err);
    res.status(500).json({ error: 'The translation did not work' });
  }
});

// ── Reference data ─────────────────────────────────────────────────────────
// Type-ahead lists for the review-modal / upload dropdowns. `q` matches Arabic or
// English (normalised, hamza/alef/taa-marbuta insensitive); no `q` = alphabetical
// page. Scoped to a country when `countryCode` is given (+ country-less rows).
const refRowOut = (r) => ({ id: r.id, name_en: r.en, name_ar: r.ar, region: r.region, live_id: r.liveId });
const searchEndpoint = (key) => async (req, res) => {
  try {
    const { countryCode, q } = req.query;
    const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 30));
    const refs = await loadRefs(await getConnection());
    // ?pending=1 -> only rows not in the live list yet (admin review of pending sources)
    const rows = req.query.pending === '1' ? refs[key].filter((r) => !r.liveId) : refs[key];
    res.json(searchRows(rows, String(q || ''), String(countryCode || ''), limit).map(refRowOut));
  } catch (err) {
    console.error(`Error searching ${key}`, err);
    res.status(500).json({ error: `Failed to search ${key}` });
  }
};
app.get('/api/entities', searchEndpoint('publishers'));
app.get('/api/sources', searchEndpoint('resources'));

// Reviewer: "Pending", the right source isn't in the list yet. Creates (or reuses) a
// pending source for the country so the tender can still be saved and approved.
app.post('/api/sources', requireRole('editor'), async (req, res) => {
  try {
    const { name_en, name_ar, region } = req.body || {};
    res.status(201).json(await addPendingSource(await getConnection(), { nameEn: name_en, nameAr: name_ar, region }));
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ error: err.message });
    console.error('Error adding pending source', err);
    res.status(500).json({ error: 'Failed to add the source' });
  }
});

// Admin: bulk add / update sources from a CSV (Profile -> Sources). Body: { csv } or { rows }.
app.post('/api/sources/import', requireRole('admin'), async (req, res) => {
  try {
    let rows = req.body?.rows;
    if (typeof req.body?.csv === 'string') {
      const parsed = parseCsv(req.body.csv);
      if (parsed.error) return res.status(400).json({ error: parsed.error });
      rows = parsed.rows;
    }
    if (!Array.isArray(rows) || !rows.length) return res.status(400).json({ error: 'The file has no rows to import' });
    if (rows.length > 2000) return res.status(400).json({ error: 'That file has too many rows. Please upload 2,000 or fewer at a time' });
    res.json(await importSources(await getConnection(), rows));
  } catch (err) {
    console.error('Error importing sources', err);
    res.status(500).json({ error: 'Failed to import sources' });
  }
});

app.get('/api/ad-types', async (req, res) => {
  try {
    const refs = await loadRefs(await getConnection());
    res.json(refs.adTypes.map((a) => ({ id: a.id, name_en: a.en, name_ar: a.ar })));
  } catch (err) {
    console.error('Error fetching ad types', err);
    res.status(500).json({ error: 'Failed to fetch ad types' });
  }
});

// ── Watchlists ────────────────────────────────────────────────────────────
// Saved sets of portal URLs the scheduled scraper (scrape-job.mjs, Sequence B)
// re-visits. CRUD only here; the job reads `active` lists and writes scrape_runs.
const WATCHLIST_URL_CAP = 3000; // per list; split a country across several lists

function cleanUrlList(input) {
  const parts = Array.isArray(input) ? input : String(input || '').split(/\r?\n/);
  const seen = new Set();
  const out = [];
  for (const raw of parts) {
    const u = String(raw || '').trim();
    if (!/^https?:\/\//i.test(u) || seen.has(u)) continue;
    seen.add(u);
    out.push(u);
    if (out.length >= WATCHLIST_URL_CAP) break;
  }
  return out;
}

const isRealDate = (d) => d && new Date(d).getFullYear() > 1901;

function mapWatchlistRow(r) {
  let urls = [];
  try { urls = JSON.parse(r.urls || '[]'); } catch { urls = []; }
  return {
    id: Number(r.id),
    name: r.name || '',
    country: r.country_code || '',
    urls,
    active: !!r.active,
    lastRunAt: isRealDate(r.last_run_at) ? r.last_run_at : null,
    createdAt: r.created_at,
  };
}

app.get('/api/watchlists', async (req, res) => {
  try {
    const conn = await getConnection();
    const rq = conn.request();
    let q = 'SELECT * FROM watchlists';
    if (/^[A-Za-z]{2}$/.test(req.query.country || '')) {
      q += ' WHERE country_code = @c';
      rq.input('c', sql.NVarChar(10), String(req.query.country).toUpperCase());
    } else {
      const scope = countryScope(req, rq, 'country_code');
      if (scope) q += ` WHERE ${scope}`;
    }
    const r = await rq.query(q + ' ORDER BY id');
    res.json(r.recordset.map(mapWatchlistRow));
  } catch (err) {
    console.error('Error fetching watchlists', err);
    res.status(500).json({ error: 'Failed to fetch watchlists' });
  }
});

app.post('/api/watchlists', requireRole('editor'), async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const country = String(req.body?.country || '').toUpperCase();
    if (!name) return res.status(400).json({ error: 'Please enter a name' });
    if (!/^[A-Z]{2}$/.test(country)) return res.status(400).json({ error: 'Please choose a country first' });
    const urls = cleanUrlList(req.body?.urls);
    const conn = await getConnection();
    const r = await conn.request()
      .input('name', sql.NVarChar(200), name)
      .input('c', sql.NVarChar(10), country)
      .input('u', sql.NVarChar(sql.MAX), JSON.stringify(urls))
      .input('a', sql.Bit, req.body?.active === false ? 0 : 1)
      .query('INSERT INTO watchlists (name, country_code, urls, active) OUTPUT INSERTED.id VALUES (@name, @c, @u, @a)');
    res.status(201).json({ id: Number(r.recordset[0].id), urls: urls.length });
  } catch (err) {
    console.error('Error creating watchlist', err);
    res.status(500).json({ error: 'Failed to create watchlist' });
  }
});

// Add one or many URLs to a country's scheduled links. Body: { country, url }
// or { country, urls: [...] }. Targets the country's first active list (else the
// oldest), creating "<CC> links" if there is none. Used by the Scheduled tab's
// "Add links" form and the URL extractor's "add this page" button.
app.post('/api/watchlists/append', requireRole('editor'), async (req, res) => {
  try {
    const country = String(req.body?.country || '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) return res.status(400).json({ error: 'Please choose a country first' });
    const incoming = cleanUrlList(req.body?.urls != null ? req.body.urls : req.body?.url);
    if (!incoming.length) return res.status(400).json({ error: 'No valid web links were found. A link must start with http:// or https://' });
    const conn = await getConnection();
    const row = (await conn.request().input('c', sql.NVarChar(10), country)
      .query('SELECT TOP 1 * FROM watchlists WHERE country_code = @c ORDER BY active DESC, id ASC')).recordset[0];
    let existing = [];
    if (row) { try { existing = JSON.parse(row.urls || '[]'); } catch { existing = []; } }
    const have = new Set(existing);
    const fresh = incoming.filter((u) => !have.has(u));
    const merged = [...existing, ...fresh].slice(0, WATCHLIST_URL_CAP);
    let id, name;
    if (!row) {
      name = `${country} links`;
      const ins = await conn.request()
        .input('name', sql.NVarChar(200), name)
        .input('c', sql.NVarChar(10), country)
        .input('u', sql.NVarChar(sql.MAX), JSON.stringify(merged))
        .query('INSERT INTO watchlists (name, country_code, urls) OUTPUT INSERTED.id VALUES (@name, @c, @u)');
      id = Number(ins.recordset[0].id);
    } else {
      id = Number(row.id);
      name = row.name;
      if (fresh.length) {
        await conn.request().input('id', sql.Int, id)
          .input('u', sql.NVarChar(sql.MAX), JSON.stringify(merged))
          .query('UPDATE watchlists SET urls = @u WHERE id = @id');
      }
    }
    res.json({
      watchlistId: id, name,
      added: fresh.length,
      duplicates: incoming.length - fresh.length,
      total: merged.length,
    });
  } catch (err) {
    console.error('Error appending to watchlist', err);
    res.status(500).json({ error: 'Failed to update watchlist' });
  }
});

// Remove one URL from whichever of a country's lists holds it.
app.post('/api/watchlists/remove-url', requireRole('editor'), async (req, res) => {
  try {
    const country = String(req.body?.country || '').toUpperCase();
    const url = String(req.body?.url || '').trim();
    if (!/^[A-Z]{2}$/.test(country)) return res.status(400).json({ error: 'Please choose a country first' });
    if (!url) return res.status(400).json({ error: 'Please enter a web link' });
    const conn = await getConnection();
    const rows = (await conn.request().input('c', sql.NVarChar(10), country)
      .query('SELECT id, urls FROM watchlists WHERE country_code = @c')).recordset;
    let removed = 0;
    for (const r of rows) {
      let urls = [];
      try { urls = JSON.parse(r.urls || '[]'); } catch { urls = []; }
      const next = urls.filter((u) => u !== url);
      if (next.length !== urls.length) {
        removed += urls.length - next.length;
        await conn.request().input('id', sql.Int, r.id)
          .input('u', sql.NVarChar(sql.MAX), JSON.stringify(next))
          .query('UPDATE watchlists SET urls = @u WHERE id = @id');
      }
    }
    res.json({ removed });
  } catch (err) {
    console.error('Error removing watchlist url', err);
    res.status(500).json({ error: 'Failed to update watchlist' });
  }
});

// Turn scheduled scraping on/off for a whole country at once.
app.post('/api/watchlists/set-active', requireRole('editor'), async (req, res) => {
  try {
    const country = String(req.body?.country || '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) return res.status(400).json({ error: 'Please choose a country first' });
    const active = req.body?.active ? 1 : 0;
    const conn = await getConnection();
    const r = await conn.request()
      .input('c', sql.NVarChar(10), country)
      .input('a', sql.Bit, active)
      .query('UPDATE watchlists SET active = @a WHERE country_code = @c');
    res.json({ active: !!active, updated: r.rowsAffected?.[0] || 0 });
  } catch (err) {
    console.error('Error toggling watchlists', err);
    res.status(500).json({ error: 'Failed to update watchlist' });
  }
});

app.put('/api/watchlists/:id', requireRole('editor'), async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'That item could not be found. Refresh the page and try again' });
    const conn = await getConnection();
    if (!(await rowCountryOk(req, conn, 'watchlists', 'country_code', id))) return res.status(403).json(NO_COUNTRY_ACCESS);
    const rq = conn.request().input('id', sql.Int, id);
    const sets = [];
    if (req.body?.name != null) { sets.push('name = @name'); rq.input('name', sql.NVarChar(200), String(req.body.name).trim()); }
    if (req.body?.country != null) {
      const c = String(req.body.country).toUpperCase();
      if (!/^[A-Z]{2}$/.test(c)) return res.status(400).json({ error: 'Please choose a country first' });
      sets.push('country_code = @c'); rq.input('c', sql.NVarChar(10), c);
    }
    if (req.body?.urls != null) { sets.push('urls = @u'); rq.input('u', sql.NVarChar(sql.MAX), JSON.stringify(cleanUrlList(req.body.urls))); }
    if (req.body?.active != null) { sets.push('active = @a'); rq.input('a', sql.Bit, req.body.active ? 1 : 0); }
    if (!sets.length) return res.status(400).json({ error: 'There was nothing to change' });
    await rq.query(`UPDATE watchlists SET ${sets.join(', ')} WHERE id = @id`);
    res.json({ ok: true });
  } catch (err) {
    console.error('Error updating watchlist', err);
    res.status(500).json({ error: 'Failed to update watchlist' });
  }
});

app.delete('/api/watchlists/:id', requireRole('editor'), async (req, res) => {
  try {
    const conn = await getConnection();
    if (!(await rowCountryOk(req, conn, 'watchlists', 'country_code', parseInt(req.params.id, 10)))) return res.status(403).json(NO_COUNTRY_ACCESS);
    await conn.request().input('id', sql.Int, parseInt(req.params.id, 10))
      .query('DELETE FROM watchlists WHERE id = @id');
    res.json({ ok: true });
  } catch (err) {
    console.error('Error deleting watchlist', err);
    res.status(500).json({ error: 'Failed to delete watchlist' });
  }
});

// Manual trigger for the scheduled scraper ("Run Now" in the Scheduled tab).
// Spawns the same server/scrape-job.mjs the Windows Task Scheduler runs, detached, so
// the HTTP request returns immediately, progress shows up via the existing
// scrape_runs polling. scrape-job.mjs's own "already running" guard still
// applies, so double-clicking Run Now is harmless.
app.post('/api/scrape-runs/run-now', requireRole('editor'), async (req, res) => {
  const country = String(req.body?.country || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) return res.status(400).json({ error: 'Please choose a country first' });
  try {
    const child = spawn(process.execPath, ['server/scrape-job.mjs', '--country', country], {
      cwd: process.cwd(),
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
    res.json({ started: true });
  } catch (err) {
    console.error('Error starting scrape run', err);
    res.status(500).json({ error: 'Failed to start the scrape' });
  }
});

// Self-tracked Claude API spend for the "Usage" dashboard (Profile menu).
// See lib/usage.mjs, everything here is derived from api_usage, which every
// Claude call in the app writes to.
app.get('/api/usage', requireRole('admin'), async (req, res) => {
  try {
    const conn = await getConnection();
    const days = Math.max(1, Math.min(90, parseInt(req.query.days, 10) || 30));

    const [today, series, byKind, allTime] = await Promise.all([
      conn.request().query(
        `SELECT ISNULL(SUM(cost_usd),0) AS cost, ISNULL(SUM(input_tokens),0) AS inputTokens,
                ISNULL(SUM(output_tokens),0) AS outputTokens, COUNT(*) AS calls
         FROM api_usage WHERE CAST(created_at AS DATE) = CAST(GETDATE() AS DATE)`,
      ),
      conn.request().input('days', sql.Int, days).query(
        `SELECT CAST(created_at AS DATE) AS date, SUM(cost_usd) AS cost, COUNT(*) AS calls
         FROM api_usage WHERE created_at >= DATEADD(day, -@days, CAST(GETDATE() AS DATE))
         GROUP BY CAST(created_at AS DATE) ORDER BY date`,
      ),
      conn.request().input('days', sql.Int, days).query(
        `SELECT kind, SUM(cost_usd) AS cost, SUM(input_tokens) AS inputTokens,
                SUM(output_tokens) AS outputTokens, COUNT(*) AS calls
         FROM api_usage WHERE created_at >= DATEADD(day, -@days, CAST(GETDATE() AS DATE))
         GROUP BY kind ORDER BY cost DESC`,
      ),
      conn.request().query('SELECT ISNULL(SUM(cost_usd),0) AS cost, COUNT(*) AS calls FROM api_usage'),
    ]);

    res.json({
      today: {
        cost: Number(today.recordset[0].cost) || 0,
        inputTokens: Number(today.recordset[0].inputTokens) || 0,
        outputTokens: Number(today.recordset[0].outputTokens) || 0,
        calls: Number(today.recordset[0].calls) || 0,
      },
      series: series.recordset.map((r) => ({
        date: r.date.toISOString().slice(0, 10),
        cost: Number(r.cost) || 0,
        calls: Number(r.calls) || 0,
      })),
      byKind: byKind.recordset.map((r) => ({
        kind: r.kind,
        cost: Number(r.cost) || 0,
        inputTokens: Number(r.inputTokens) || 0,
        outputTokens: Number(r.outputTokens) || 0,
        calls: Number(r.calls) || 0,
      })),
      allTime: { cost: Number(allTime.recordset[0].cost) || 0, calls: Number(allTime.recordset[0].calls) || 0 },
    });
  } catch (err) {
    console.error('Error fetching usage', err);
    res.status(500).json({ error: 'Failed to fetch usage' });
  }
});

app.get('/api/scrape-runs', async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 20));
    const conn = await getConnection();
    const rq = conn.request().input('n', sql.Int, limit);
    let where = '';
    if (/^[A-Za-z]{2}$/.test(req.query.country || '')) {
      where = ' WHERE country_code = @c';
      rq.input('c', sql.NVarChar(10), String(req.query.country).toUpperCase());
    } else {
      const scope = countryScope(req, rq, 'country_code');
      if (scope) where = ` WHERE ${scope}`;
    }
    const r = await rq.query(`SELECT TOP (@n) * FROM scrape_runs${where} ORDER BY id DESC`);
    res.json(r.recordset.map((row) => {
      let errors = [];
      try { errors = JSON.parse(row.errors || '[]'); } catch { errors = []; }
      const running = !isRealDate(row.finished_at);
      return {
        id: Number(row.id),
        watchlistId: Number(row.watchlist_id),
        watchlistName: row.watchlist_name || '',
        startedAt: row.started_at,
        finishedAt: running ? null : row.finished_at,
        running,
        linksTotal: Number(row.links_total),
        linksDone: Number(row.links_done),
        newCount: Number(row.new_count),
        updatedCount: Number(row.updated_count),
        skippedCount: Number(row.skipped_count),
        failedCount: Number(row.failed_count),
        errors,
      };
    }));
  } catch (err) {
    console.error('Error fetching scrape runs', err);
    res.status(500).json({ error: 'Failed to fetch scrape runs' });
  }
});

// ── Tenders ───────────────────────────────────────────────────────────────
// Optional filters keep the payload small as the table grows:
//   ?country=JO   ?kind=images|url   ?reviewState=Review|Approved
//   ?limit=N&offset=M  (paging; needs limit)
app.get('/api/tenders', async (req, res) => {
  try {
    const { country, kind, reviewState, limit, offset } = req.query;
    const conn = await getConnection();
    const request = conn.request();
    const where = [];
    if (country && /^[A-Za-z]{2}$/.test(country)) {
      where.push('t.country_code = @country');
      request.input('country', sql.NVarChar(10), String(country).toUpperCase());
    } else {
      const scope = countryScope(req, request, 't.country_code');
      if (scope) where.push(scope);
    }
    if (kind === 'url') where.push("t.source_url <> ''");
    else if (kind === 'images') where.push("t.source_url = ''");
    if (reviewState === 'Approved') where.push("t.review_state = 'Approved'");
    else if (reviewState === 'Review') where.push("t.review_state <> 'Approved'");

    let q = `
      SELECT
        t.*,
        e.name_en AS entity_name_en,
        e.name_ar AS entity_name_ar,
        s.name_en AS source_name_en,
        s.name_ar AS source_name_ar,
        e.live_id AS entity_live_id,
        e.type_id AS entity_type_id,
        s.live_id AS source_live_id
      FROM tenders t
      LEFT JOIN entities e ON t.entity_id = e.id
      LEFT JOIN sources  s ON t.source_id = s.id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY t.id ASC`;
    if (limit) {
      const lim = Math.max(1, Math.min(5000, parseInt(limit, 10) || 0));
      const off = Math.max(0, parseInt(offset, 10) || 0);
      q += ` OFFSET ${off} ROWS FETCH NEXT ${lim} ROWS ONLY`;
    }
    const result = await request.query(q);
    res.json(await withCategories(conn, result.recordset.map(mapTenderRow)));
  } catch (err) {
    console.error('Error fetching tenders', err);
    res.status(500).json({ error: 'Failed to fetch tenders' });
  }
});

// Bulk create, one transaction, per-row dedupe, returns [{id, duplicate}] in
// the same order as the input. Replaces N sequential POST /api/tenders calls.
app.post('/api/tenders/bulk', requireRole('editor'), async (req, res) => {
  const list = Array.isArray(req.body?.tenders) ? req.body.tenders : null;
  if (!list) return res.status(400).json({ error: 'Something was missing from that request. Refresh the page and try again' });
  if (list.length > 500) return res.status(400).json({ error: 'That is too many tenders at once. Please do 500 or fewer at a time' });

  const conn = await getConnection();
  const refs = await loadRefs(conn);
  const tx = new sql.Transaction(conn);
  await tx.begin();
  try {
    const results = [];
    for (const t of list) {
      applyRefs(refs, t); // publisher / ad type / categories -> live ids
      // A publisher we could not match to the list stays EMPTY: we never invent one. (A person typing a new one in
      // the review card still gets it created, see POST /api/tenders.)
      if (!t.entityId) t.entityName = '';
      // A fresh extraction never arrives approved; never let a bad row skip the gate.
      if (t.reviewState === 'Approved' && approvalProblems(t).length) t.reviewState = 'Review';
      t.approvedBy = req.user.username;
      results.push({ id: await insertTender(tx, t), duplicate: false });
    }
    await tx.commit();
    res.status(201).json({ results });
  } catch (err) {
    invalidateRefs(); // the cache may have loaded rows this rolled-back transaction created
    await tx.rollback().catch(() => {});
    console.error('Error bulk-saving tenders', err);
    res.status(500).json({ error: 'Failed to save tenders', detail: err.message });
  }
});

// Supplementary attachments (PDF/PNG/JPG) added in the review modal, separate
// from the auto-extracted `attachment` image/doc, stored as a list on the tender.
const ATTACHMENT_TYPES = [...IMAGE_TYPES, 'application/pdf'];
app.post('/api/upload-attachment', requireRole('editor'), upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Please choose a file first' });
  if (!ATTACHMENT_TYPES.includes(req.file.mimetype))
    return res.status(400).json({ error: 'Use an image (JPG/PNG/WEBP) or PDF' });
  const countryCode = (req.body.country || 'JO').toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode))
    return res.status(400).json({ error: 'Please choose a country first' });
  if (!mayUseCountry(req.user, countryCode))
    return res.status(403).json({ error: 'Your account does not have access to that country. Ask an administrator to add it.' });
  const dir = path.join(dataBaseDir, countryCode, 'attachments');
  fs.mkdirSync(dir, { recursive: true });
  const ext = EXT_BY_TYPE[req.file.mimetype] || 'bin';
  const fileName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(dir, fileName), req.file.buffer);
  res.json({ url: `/data/${countryCode}/attachments/${fileName}`, name: req.file.originalname });
});

app.post('/api/tenders', requireRole('editor'), async (req, res) => {
  try {
    const t = req.body;
    const conn = await getConnection();
    if (!(await rowCountryOk(req, conn, 'tenders', 'country_code', t?.id))) return res.status(403).json(NO_COUNTRY_ACCESS);

    // Validate/complete the live-id fields (ad type, 1-10 categories, publisher link).
    applyRefs(await loadRefs(conn), t);
    // Link the issuing entity to an entities row (matched by normalised name; a
    // pending row is created only when nothing in the live list is close).
    if (!t.entityId && t.entityName && t.entityName.trim()) {
      t.entityId = await resolveEntityId(conn, t.entityName, t.country);
    }
    // Approval is the gate to the TenderJo handoff, refuse it while a field the
    // Field Standard marks Required is missing, instead of exporting a broken row.
    t.approvedBy = req.user.username;
    if (t.reviewState === 'Approved') {
      const missing = approvalProblems(t);
      if (missing.length)
        return res.status(400).json({ error: `Cannot approve, missing or invalid: ${missing.join(', ')}`, missing });
    }

    // Update in place when the row still exists.
    if (t.id && Number.isInteger(Number(t.id))) {
      const check = await conn.request().input('id', sql.Int, Number(t.id))
        .query('SELECT id FROM tenders WHERE id = @id');
      if (check.recordset.length > 0) {
        await updateTender(conn, Number(t.id), t);
        return res.json({ id: Number(t.id), message: 'Tender updated successfully' });
      }
    }

    const id = await insertTender(conn, t);
    res.status(201).json({ id, message: 'Tender created successfully' });
  } catch (err) {
    console.error('Error saving tender', err);
    res.status(500).json({ error: 'Failed to save tender' });
  }
});

app.delete('/api/tenders/:id', requireRole('admin'), async (req, res) => {
  try {
    const conn = await getConnection();
    await conn.request().input('id', sql.Int, parseInt(req.params.id, 10))
      .query('DELETE FROM tenders WHERE id = @id');
    res.json({ message: 'Tender deleted successfully' });
  } catch (err) {
    console.error('Error deleting tender', err);
    res.status(500).json({ error: 'Failed to delete tender' });
  }
});

// Admin picks specific rows (checkboxes + "select all") and deletes just
// those, replaces the old all-or-nothing database wipe with a precise tool.
app.post('/api/tenders/bulk-delete', requireRole('admin'), async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map((n) => parseInt(n, 10)).filter(Number.isInteger) : null;
  if (!ids || !ids.length) return res.status(400).json({ error: 'Something was missing from that request. Refresh the page and try again' });
  if (ids.length > 500) return res.status(400).json({ error: 'That is too many tenders at once. Please do 500 or fewer at a time' });
  try {
    const conn = await getConnection();
    const request = conn.request();
    const placeholders = ids.map((id, i) => { request.input(`id${i}`, sql.Int, id); return `@id${i}`; }).join(',');
    const result = await request.query(`DELETE FROM tenders WHERE id IN (${placeholders})`);
    res.json({ deleted: result.rowsAffected[0] });
  } catch (err) {
    console.error('Error bulk-deleting tenders', err);
    res.status(500).json({ error: 'Failed to delete tenders' });
  }
});

// Optional external hand-off used by the UI's Publish action. No-op unless a
// webhook is configured; never blocks the local approve.
app.post('/api/approve-tender', requireRole('editor'), async (req, res) => {
  const url = process.env.APPROVAL_WEBHOOK_URL;
  if (url) {
    try {
      // Same ID-keyed payload the pull API serves (see /api/export/tenders).
      const [row] = req.body?.id
        ? await loadExportRows(await getConnection(), 't.id = @id', (r) => r.input('id', sql.Int, Number(req.body.id)))
        : [];
      await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...req.body, export: row ? toExportPayload(row, baseUrlOf(req), COUNTRY_IDS) : undefined }),
      });
    } catch (err) {
      console.warn('Approval webhook failed:', err.message);
    }
  }
  res.json({ ok: true });
});

// ── Approved-tender export (the TenderJo site pulls; crossed by ID) ─────────
// GET  /api/export/tenders[?all=1&country=JO&since=ISO&limit=200]
//        approved tenders not yet acknowledged (or edited since), in the PDF's
//        payload shape. Rows failing the Required-field check come back under
//        `skipped` with the reason instead of being exported broken.
// POST /api/export/ack  { items: [{ tender_id, live_tender_id? }] }
//        the live site confirms it took them (and tells us its TND_ID).
// Auth: `X-Api-Key: $EXPORT_API_KEY` (server-to-server) or an editor session.
// Optional live numeric tnd_country ids, e.g. COUNTRY_IDS={"JO":77,"SA":...}; unset = send the code only.
const COUNTRY_IDS = (() => { try { return JSON.parse(process.env.COUNTRY_IDS || '{}'); } catch { return {}; } })();
const baseUrlOf = (req) => (process.env.PUBLIC_BASE_URL || `${req.protocol}://${req.get('host')}`).replace(/\/$/, '');

async function loadExportRows(conn, where, bind, tail = '') {
  const r = conn.request();
  bind?.(r);
  const q = await r.query(`
    SELECT t.*,
      e.name_en AS entity_name_en, e.name_ar AS entity_name_ar, e.live_id AS entity_live_id, e.type_id AS entity_type_id,
      s.name_en AS source_name_en, s.name_ar AS source_name_ar, s.live_id AS source_live_id
    FROM tenders t
    LEFT JOIN entities e ON t.entity_id = e.id
    LEFT JOIN sources  s ON t.source_id = s.id
    WHERE ${where} ${tail}`);
  return withCategories(conn, q.recordset.map(mapTenderRow));
}

app.get('/api/export/tenders', requireRole('editor'), async (req, res) => {
  try {
    const conn = await getConnection();
    const where = ["t.review_state = 'Approved'"];
    if (req.query.all !== '1') where.push("(t.exported_at < '1901-01-01' OR t.exported_at < t.updated_at)");
    const country = String(req.query.country || '').toUpperCase();
    if (/^[A-Z]{2}$/.test(country)) where.push('t.country_code = @country');
    else {
      const list = allowedCountries(req.user);
      if (list.length) where.push(`t.country_code IN (${list.map((c) => `'${c}'`).join(',')})`); // codes are validated A-Z pairs
    }
    const since = req.query.since ? new Date(String(req.query.since)) : null;
    const sinceOk = since && !Number.isNaN(since.getTime());
    if (sinceOk) where.push('t.approved_at >= @since');
    const limit = Math.max(1, Math.min(1000, parseInt(req.query.limit, 10) || 200));
    const rows = await loadExportRows(
      conn,
      where.join(' AND '),
      (r) => {
        if (/^[A-Z]{2}$/.test(country)) r.input('country', sql.NVarChar(10), country);
        if (sinceOk) r.input('since', sql.DateTime, since);
      },
      `ORDER BY t.id OFFSET 0 ROWS FETCH NEXT ${limit} ROWS ONLY`,
    );
    const tenders = [];
    const skipped = [];
    for (const t of rows) {
      const problems = approvalProblems(t);
      // A pending source has no live resource id yet, hold the tender back (it is
      // released automatically once an admin gives that source its live id).
      if (!t.sourceLiveId) problems.push('sourcePending');
      if (problems.length) skipped.push({ tender_id: t.id, problems });
      else tenders.push(toExportPayload(t, baseUrlOf(req), COUNTRY_IDS));
    }
    res.json({ count: tenders.length, tenders, skipped });
  } catch (err) {
    console.error('Error exporting tenders', err);
    res.status(500).json({ error: 'Failed to export tenders' });
  }
});

app.post('/api/export/ack', requireRole('editor'), async (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items : null;
  if (!items) return res.status(400).json({ error: 'Something was missing from that request. Refresh the page and try again' });
  if (items.length > 500) return res.status(400).json({ error: 'That is too many at once. Please do 500 or fewer at a time' });
  try {
    const conn = await getConnection();
    let acknowledged = 0;
    for (const it of items) {
      const id = parseInt(it?.tender_id, 10);
      if (!Number.isInteger(id)) continue;
      const r = await conn.request()
        .input('id', sql.Int, id)
        .input('live', sql.Int, parseInt(it.live_tender_id, 10) || 0)
        .query(`UPDATE tenders SET exported_at = GETDATE(),
                  live_tender_id = CASE WHEN @live > 0 THEN @live ELSE live_tender_id END
                WHERE id = @id AND review_state = 'Approved'`);
      acknowledged += r.rowsAffected[0];
    }
    res.json({ acknowledged });
  } catch (err) {
    console.error('Error acknowledging export', err);
    res.status(500).json({ error: 'Failed to acknowledge' });
  }
});

// Turn multer's upload errors (e.g. file too large) into a clean JSON 400.
app.use((err, req, res, next) => {
  if (err && err.name === 'MulterError') {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'A file exceeds the 20 MB limit' : err.message;
    return res.status(400).json({ error: msg });
  }
  next(err);
});

// Production SPA fallback: any non-API, non-data GET returns the built index.html
// so client-side routing / a hard refresh works. Registered last so it never
// shadows a real route.
if (serveBuiltUI) {
  app.get(/^\/(?!api\/|data\/).*/, (req, res) => res.sendFile(path.join(distDir, 'index.html')));
}

purgeOldLogs();
setInterval(purgeOldLogs, 6 * 3600_000).unref();
app.listen(port, () => {
  const where = serveBuiltUI ? `app + API on http://localhost:${port}` : `API on http://localhost:${port}`;
  console.log(`TenderJo ${where} (model: ${CLAUDE_MODEL})`);
  // Never print the password (process managers keep these logs). It is only used to seed
  // the FIRST admin account; every account after that lives in the users table.
  console.log(`First-run admin username: ${process.env.ADMIN_USER || 'admin'} (password: ADMIN_PASS in .env)`);
  if (!process.env.ADMIN_PASS)
    console.warn('WARNING: ADMIN_PASS is not set, a first admin created now would use the built-in default password. Set ADMIN_PASS in .env BEFORE the first boot.');
});

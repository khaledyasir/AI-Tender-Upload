import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import Anthropic from '@anthropic-ai/sdk';
import sql from 'mssql/msnodesqlv8.js';
import fs from 'fs';
import path from 'path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { extractTenderFromUrl } from './extract-url.mjs';
import { getPool as getConnection } from './lib/db.mjs';
import {
  todayISO,
  extractionPrompt,
  parseTendersJson,
  salvageTenderObjects,
  rowKey,
  normaliseTender,
  IMAGE_TYPES,
  DOCX_TYPE,
  EXT_BY_TYPE,
  sourceBlockFor,
  resolveEntityId,
  findDuplicateTender,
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
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  res.header('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});
// ── Auth ───────────────────────────────────────────────────────────────────
// Temporary single-account gate. Swap for the TenderJo company DB / employee
// admin accounts later — only /api/login, /api/logout and the middleware change.
const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS = process.env.ADMIN_PASS || 'tenderjo2026';
const sessions = new Set(); // in-memory bearer tokens (cleared on restart)

// Reject unauthenticated /api/* BEFORE the body parser runs, so anonymous
// callers can't force a 50 MB parse.
app.use('/api', (req, res, next) => {
  if (req.method === 'OPTIONS' || req.path === '/login' || req.path === '/logout') return next();
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (sessions.has(token)) return next();
  res.status(401).json({ error: 'Authentication required' });
});

app.use(express.json({ limit: '50mb' }));

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  if (username === ADMIN_USER && password === ADMIN_PASS) {
    const token = crypto.randomUUID();
    sessions.add(token);
    return res.json({ token, user: username });
  }
  res.status(401).json({ error: 'Invalid username or password' });
});

app.post('/api/logout', (req, res) => {
  sessions.delete((req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  res.json({ ok: true });
});

// 20 MB/file — a base64 PDF must still fit Anthropic's 32 MB request limit.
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

// Retry transient Anthropic errors (rate limits / overload / network blips).
async function callClaudeWithRetry(params, tries = 3) {
  let lastErr;
  for (let attempt = 1; attempt <= tries; attempt++) {
    try {
      return await anthropic.messages.create(params);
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
async function extractImageTenders(mediaType, buffer, currentDate, label) {
  const imageBlock = await sourceBlockFor(mediaType, buffer);
  const collected = [];
  const seenKeys = new Set();
  let extra = '';
  const MAX_ROUNDS = 8;

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const resp = await callClaudeWithRetry({
      model: CLAUDE_MODEL,
      max_tokens: 8192,
      system:
        'You are a precise data-extraction engine. You reply with exactly one valid JSON object and no other text.',
      messages: [
        { role: 'user', content: [imageBlock, { type: 'text', text: extractionPrompt(currentDate) + extra }] },
      ],
    });

    const stop = resp.stop_reason;
    const txt = resp.content.find((c) => c.type === 'text')?.text || '';
    console.log(
      `[extract] ${label} round ${round}: stop_reason=${stop}, ` +
      `out_tokens=${resp.usage?.output_tokens ?? '?'}, chars=${txt.length}`,
    );

    let batch = parseTendersJson(txt)?.tenders;
    if (!batch || !batch.length) batch = salvageTenderObjects(txt);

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

  if (!collected.length) throw new Error('the AI did not return valid tender data for this image');
  return collected;
}

app.post('/api/extract-tenders', upload.array('images'), async (request, response) => {
  if (!request.files || request.files.length === 0)
    return response.status(400).json({ error: 'No files uploaded' });

  const accepted = [...IMAGE_TYPES, 'application/pdf', DOCX_TYPE, 'text/plain'];
  const bad = request.files.find((f) => !accepted.includes(f.mimetype));
  if (bad)
    return response.status(400).json({
      error:
        bad.mimetype === 'application/msword'
          ? 'Old .doc files are not supported — save as PDF or .docx and re-upload'
          : `Unsupported file "${bad.originalname}". Use an image (JPG/PNG/WEBP), PDF, .docx, or .txt`,
    });

  // `country` is used to build a filesystem path — must be a plain 2-letter code.
  const countryCode = (request.body.country || 'JO').toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode))
    return response.status(400).json({ error: 'country must be a 2-letter ISO code' });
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

  // Process images with a small concurrency pool (bulk uploads).
  let cursor = 0;
  const worker = async () => {
    while (cursor < jobs.length) {
      const job = jobs[cursor++];
      const label = many ? `image ${job.i + 1}/${jobs.length}` : 'image';
      try {
        const rows = await extractImageTenders(job.file.mimetype, job.file.buffer, currentDate, label);
        for (const raw of rows) {
          const t = normaliseTender(raw, currentDate);
          t.attachment = job.attachmentUrl;
          t.country = countryCode;
          t.sourceId = sourceId;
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
app.post('/api/extract-tender-url', async (req, res) => {
  const { url, country, sourceId, sinceDate } = req.body || {};
  if (!url || !/^https?:\/\//i.test(url))
    return res.status(400).json({ error: 'A valid http(s) tender URL is required' });
  try {
    const out = await extractTenderFromUrl(url, anthropic, CLAUDE_MODEL, {
      fallbackCountry: country ? String(country).toUpperCase() : undefined,
      sinceDate: sinceDate || undefined,
    });
    for (const t of out.tenders) {
      if (country) t.country = String(country).toUpperCase();
      if (sourceId) t.sourceId = parseInt(sourceId, 10);
    }
    // skipped (nothing new since sinceDate) is a normal 200 outcome, not an error.
    res.status(out.tenders.length || out.skipped ? 200 : 502).json(out);
  } catch (err) {
    console.error('[extract-url] failed:', err);
    res.status(500).json({ error: `URL extraction failed: ${err.message}` });
  }
});

// Translate a single field (used by the "Translate → عربي" button on English-only tenders).
app.post('/api/translate', async (req, res) => {
  const { text: src, to } = req.body || {};
  if (!src || !src.trim()) return res.json({ text: '' });
  try {
    const r = await callClaudeWithRetry({
      model: CLAUDE_MODEL,
      max_tokens: 1024,
      system:
        `Translate the user's text into ${to === 'en' ? 'clear professional English' : 'Modern Standard Arabic'}. ` +
        'It is a government tender field. Reply with ONLY the translation — no quotes, no notes, no transliteration.',
      messages: [{ role: 'user', content: src.slice(0, 4000) }],
    });
    res.json({ text: r.content.find((c) => c.type === 'text')?.text?.trim() || '' });
  } catch (err) {
    console.error('[translate] failed:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Reference data ─────────────────────────────────────────────────────────
app.get('/api/entities', async (req, res) => {
  try {
    const { countryCode } = req.query;
    const conn = await getConnection();
    const request = conn.request();
    let query = 'SELECT id, name_en, name_ar, region FROM entities WHERE id > 0';
    if (countryCode) {
      query += ' AND region = @region';
      request.input('region', sql.NVarChar(10), countryCode);
    }
    query += ' ORDER BY name_en';
    const result = await request.query(query);
    res.json(result.recordset);
  } catch (err) {
    console.error('Error fetching entities', err);
    res.status(500).json({ error: 'Failed to fetch entities' });
  }
});

app.get('/api/sources', async (req, res) => {
  try {
    const { countryCode } = req.query;
    const conn = await getConnection();
    const request = conn.request();
    let query = 'SELECT id, name_en, name_ar, region FROM sources WHERE id > 0';
    if (countryCode) {
      query += ' AND region = @region';
      request.input('region', sql.NVarChar(10), countryCode);
    }
    query += ' ORDER BY name_en';
    const result = await request.query(query);
    res.json(result.recordset);
  } catch (err) {
    console.error('Error fetching sources', err);
    res.status(500).json({ error: 'Failed to fetch sources' });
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
    }
    const r = await rq.query(q + ' ORDER BY id');
    res.json(r.recordset.map(mapWatchlistRow));
  } catch (err) {
    console.error('Error fetching watchlists', err);
    res.status(500).json({ error: 'Failed to fetch watchlists' });
  }
});

app.post('/api/watchlists', async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const country = String(req.body?.country || '').toUpperCase();
    if (!name) return res.status(400).json({ error: 'name is required' });
    if (!/^[A-Z]{2}$/.test(country)) return res.status(400).json({ error: 'country must be a 2-letter code' });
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
app.post('/api/watchlists/append', async (req, res) => {
  try {
    const country = String(req.body?.country || '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) return res.status(400).json({ error: 'country must be a 2-letter code' });
    const incoming = cleanUrlList(req.body?.urls != null ? req.body.urls : req.body?.url);
    if (!incoming.length) return res.status(400).json({ error: 'no valid http(s) URL provided' });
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
app.post('/api/watchlists/remove-url', async (req, res) => {
  try {
    const country = String(req.body?.country || '').toUpperCase();
    const url = String(req.body?.url || '').trim();
    if (!/^[A-Z]{2}$/.test(country)) return res.status(400).json({ error: 'country must be a 2-letter code' });
    if (!url) return res.status(400).json({ error: 'url is required' });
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
app.post('/api/watchlists/set-active', async (req, res) => {
  try {
    const country = String(req.body?.country || '').toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) return res.status(400).json({ error: 'country must be a 2-letter code' });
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

app.put('/api/watchlists/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'bad id' });
    const conn = await getConnection();
    const rq = conn.request().input('id', sql.Int, id);
    const sets = [];
    if (req.body?.name != null) { sets.push('name = @name'); rq.input('name', sql.NVarChar(200), String(req.body.name).trim()); }
    if (req.body?.country != null) {
      const c = String(req.body.country).toUpperCase();
      if (!/^[A-Z]{2}$/.test(c)) return res.status(400).json({ error: 'country must be a 2-letter code' });
      sets.push('country_code = @c'); rq.input('c', sql.NVarChar(10), c);
    }
    if (req.body?.urls != null) { sets.push('urls = @u'); rq.input('u', sql.NVarChar(sql.MAX), JSON.stringify(cleanUrlList(req.body.urls))); }
    if (req.body?.active != null) { sets.push('active = @a'); rq.input('a', sql.Bit, req.body.active ? 1 : 0); }
    if (!sets.length) return res.status(400).json({ error: 'nothing to update' });
    await rq.query(`UPDATE watchlists SET ${sets.join(', ')} WHERE id = @id`);
    res.json({ ok: true });
  } catch (err) {
    console.error('Error updating watchlist', err);
    res.status(500).json({ error: 'Failed to update watchlist' });
  }
});

app.delete('/api/watchlists/:id', async (req, res) => {
  try {
    const conn = await getConnection();
    await conn.request().input('id', sql.Int, parseInt(req.params.id, 10))
      .query('DELETE FROM watchlists WHERE id = @id');
    res.json({ ok: true });
  } catch (err) {
    console.error('Error deleting watchlist', err);
    res.status(500).json({ error: 'Failed to delete watchlist' });
  }
});

// Manual trigger for the scheduled scraper ("Run Now" in the Scheduled tab).
// Spawns the same scrape-job.mjs the Windows Task Scheduler runs, detached, so
// the HTTP request returns immediately — progress shows up via the existing
// scrape_runs polling. scrape-job.mjs's own "already running" guard still
// applies, so double-clicking Run Now is harmless.
app.post('/api/scrape-runs/run-now', async (req, res) => {
  const country = String(req.body?.country || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) return res.status(400).json({ error: 'country must be a 2-letter code' });
  try {
    const child = spawn(process.execPath, ['scrape-job.mjs', '--country', country], {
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

app.get('/api/scrape-runs', async (req, res) => {
  try {
    const limit = Math.max(1, Math.min(200, parseInt(req.query.limit, 10) || 20));
    const conn = await getConnection();
    const rq = conn.request().input('n', sql.Int, limit);
    let where = '';
    if (/^[A-Za-z]{2}$/.test(req.query.country || '')) {
      where = ' WHERE country_code = @c';
      rq.input('c', sql.NVarChar(10), String(req.query.country).toUpperCase());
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
        s.name_ar AS source_name_ar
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
    res.json(result.recordset.map(mapTenderRow));
  } catch (err) {
    console.error('Error fetching tenders', err);
    res.status(500).json({ error: 'Failed to fetch tenders' });
  }
});

// Bulk create — one transaction, per-row dedupe, returns [{id, duplicate}] in
// the same order as the input. Replaces N sequential POST /api/tenders calls.
app.post('/api/tenders/bulk', async (req, res) => {
  const list = Array.isArray(req.body?.tenders) ? req.body.tenders : null;
  if (!list) return res.status(400).json({ error: 'expected { tenders: [...] }' });
  if (list.length > 500) return res.status(400).json({ error: 'at most 500 tenders per call' });

  const conn = await getConnection();
  const tx = new sql.Transaction(conn);
  await tx.begin();
  try {
    const results = [];
    for (const t of list) {
      if (!t.entityId && t.entityName && t.entityName.trim()) {
        t.entityId = await resolveEntityId(tx, t.entityName, t.country);
      }
      const dupId = await findDuplicateTender(tx, t);
      if (dupId) { results.push({ id: dupId, duplicate: true }); continue; }
      results.push({ id: await insertTender(tx, t), duplicate: false });
    }
    await tx.commit();
    res.status(201).json({ results });
  } catch (err) {
    await tx.rollback().catch(() => {});
    console.error('Error bulk-saving tenders', err);
    res.status(500).json({ error: 'Failed to save tenders', detail: err.message });
  }
});

// Supplementary attachments (PDF/PNG/JPG) added in the review modal — separate
// from the auto-extracted `attachment` image/doc, stored as a list on the tender.
const ATTACHMENT_TYPES = [...IMAGE_TYPES, 'application/pdf'];
app.post('/api/upload-attachment', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
  if (!ATTACHMENT_TYPES.includes(req.file.mimetype))
    return res.status(400).json({ error: 'Use an image (JPG/PNG/WEBP) or PDF' });
  const countryCode = (req.body.country || 'JO').toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode))
    return res.status(400).json({ error: 'country must be a 2-letter ISO code' });
  const dir = path.join(dataBaseDir, countryCode, 'attachments');
  fs.mkdirSync(dir, { recursive: true });
  const ext = EXT_BY_TYPE[req.file.mimetype] || 'bin';
  const fileName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(dir, fileName), req.file.buffer);
  res.json({ url: `/data/${countryCode}/attachments/${fileName}`, name: req.file.originalname });
});

app.post('/api/tenders', async (req, res) => {
  try {
    const t = req.body;
    const conn = await getConnection();

    // Link the issuing entity to an entities row (create it if new).
    if (!t.entityId && t.entityName && t.entityName.trim()) {
      t.entityId = await resolveEntityId(conn, t.entityName, t.country);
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

    // Cross-run dedupe (creates only). A genuinely re-issued tender should be
    // edited on its own row with tender_status set to "Retendering".
    const dupId = await findDuplicateTender(conn, t);
    if (dupId) {
      return res.json({ id: dupId, duplicate: true, message: 'Tender already on file' });
    }

    const id = await insertTender(conn, t);
    res.status(201).json({ id, message: 'Tender created successfully' });
  } catch (err) {
    console.error('Error saving tender', err);
    res.status(500).json({ error: 'Failed to save tender' });
  }
});

app.delete('/api/tenders/:id', async (req, res) => {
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

// Optional external hand-off used by the UI's Publish action. No-op unless a
// webhook is configured; never blocks the local approve.
app.post('/api/approve-tender', async (req, res) => {
  const url = process.env.APPROVAL_WEBHOOK_URL;
  if (url) {
    try {
      await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(req.body),
      });
    } catch (err) {
      console.warn('Approval webhook failed:', err.message);
    }
  }
  res.json({ ok: true });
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

app.listen(port, () => {
  const where = serveBuiltUI ? `app + API on http://localhost:${port}` : `API on http://localhost:${port}`;
  console.log(`TenderJo ${where} (model: ${CLAUDE_MODEL})`);
  console.log(`Login: ${ADMIN_USER} / ${ADMIN_PASS}  (override with ADMIN_USER / ADMIN_PASS in .env)`);
});

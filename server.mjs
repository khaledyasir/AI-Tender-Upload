import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import Anthropic from '@anthropic-ai/sdk';
import sql from 'mssql/msnodesqlv8.js';
import fs from 'fs';
import path from 'path';
import crypto from 'node:crypto';
import { extractTenderFromUrl } from './extract-url.mjs';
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
  ensureSchema,
} from './lib/extraction.mjs';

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

const dbConfig = {
  connectionString:
    'Driver={ODBC Driver 17 for SQL Server};Server=localhost;Database=TenderJoDB;Trusted_Connection=yes;',
  requestTimeout: 60000,
};

let pool = null;
async function getConnection() {
  if (pool) return pool;
  pool = await new sql.ConnectionPool(dbConfig).connect();
  await ensureSchema(pool); // additive migrations for a pre-existing DB
  return pool;
}

// Ensure the data dir exists and expose it for attachments.
const dataBaseDir = path.join(process.cwd(), 'data');
if (!fs.existsSync(dataBaseDir)) fs.mkdirSync(dataBaseDir, { recursive: true });
app.use('/data', express.static(dataBaseDir));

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

app.listen(port, () => {
  console.log(`TenderJo API listening on http://localhost:${port} (model: ${CLAUDE_MODEL})`);
  console.log(`Login: ${ADMIN_USER} / ${ADMIN_PASS}  (override with ADMIN_USER / ADMIN_PASS in .env)`);
});

import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import Anthropic from '@anthropic-ai/sdk';
import sql from 'mssql/msnodesqlv8.js';
import fs from 'fs';
import path from 'path';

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
app.use(express.json({ limit: '50mb' }));

const upload = multer({ storage: multer.memoryStorage() });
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
  return pool;
}

// ── Reference lists (kept in sync with the frontend) ────────────────────────
const TENDER_STATUSES = ['New', 'Retendering', 'Modified', 'Extended', 'Cancelled'];
const NOTICE_TYPES = [
  'عطاء', 'مناقصة', 'استدراج عروض اسعار', 'تأهيل مسبق', 'التعبير عن الاهتمام',
  'اشعار معلومات مسبق', 'فرصة استثمارية', 'مزاد علني', 'طلب تقديم مقترح',
  'اشعار نية الارساء', 'اشعار بالارساء', 'اشعار الالغاء', 'اشعار اختبار السوق',
  'شراء خدمات', 'توقعات المشتريات', 'اشعار التوريد', 'طلب عرض سعر',
  'طلب ابداء اهتمام', 'طلب تقديم تطبيقات',
];

const todayISO = () => new Date().toISOString().split('T')[0];

// Ensure the data dir exists and expose it for attachments.
const dataBaseDir = path.join(process.cwd(), 'data');
if (!fs.existsSync(dataBaseDir)) fs.mkdirSync(dataBaseDir, { recursive: true });
app.use('/data', express.static(dataBaseDir));

// ── Claude extraction ──────────────────────────────────────────────────────
const extractionPrompt = (currentDate) => `You are extracting government/newspaper tender notices from an image.
Output ONLY valid JSON, no prose, matching exactly:
{
  "tenders": [
    {
      "tenderNumber": "",
      "tndrNameEn": "",
      "tndrNameAr": "",
      "publishDate": "${currentDate}",
      "deadline": "",
      "tenderPrice": "",
      "tenderStatus": "New",
      "noticeType": "",
      "entity": "",
      "descriptionEn": "",
      "descriptionAr": "",
      "bidBond": "",
      "qualifications": "",
      "submissionLocation": "",
      "confidence": 0
    }
  ]
}
Rules:
- Keep the original Arabic text for every *Ar field. Provide a clean professional English translation for every *En field.
- "tenderStatus" MUST be one of: ${TENDER_STATUSES.join(', ')}. Default to "New" when unclear.
- "noticeType" MUST be one of these Arabic values (pick the closest): ${NOTICE_TYPES.join(' | ')}. If none fits, use "عطاء".
- "publishDate": if the image shows no publish/announcement date, use "${currentDate}". Use ISO YYYY-MM-DD when possible.
- "confidence": integer 0-100, your confidence in the extraction of this row.
- If the image is a table, every row is one tender object.
- Keep "descriptionEn", "descriptionAr" and "qualifications" concise — at most ~180 characters each.
- One object per distinct tender in the image. Return NOTHING except the JSON.`;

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

// Pull a { "tenders": [...] } object out of the model text, tolerating
// ```json fences or leading/trailing prose.
function parseTendersJson(text) {
  if (!text || !text.trim()) return null;
  let s = text.trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const candidates = [s];
  const first = s.indexOf('{');
  const last = s.lastIndexOf('}');
  if (first !== -1 && last > first) candidates.push(s.slice(first, last + 1));
  for (const c of candidates) {
    try {
      const obj = JSON.parse(c);
      if (obj && Array.isArray(obj.tenders)) return obj;
    } catch { /* try next candidate */ }
  }
  return null;
}

function normaliseTender(t, currentDate) {
  const status = TENDER_STATUSES.includes(t.tenderStatus) ? t.tenderStatus : 'New';
  return {
    tenderNumber: t.tenderNumber || '',
    tndrNameEn: t.tndrNameEn || t.titleEn || '',
    tndrNameAr: t.tndrNameAr || t.titleAr || '',
    publishDate: (t.publishDate || '').trim() || currentDate,
    deadline: t.deadline || t.submissionDeadline || '',
    tenderPrice: t.tenderPrice || t.documentPrice || '',
    tenderStatus: status,
    noticeType: t.noticeType || t.procurementType || 'عطاء',
    entity: t.entity || '',
    entityName: t.entityName || t.entity || '',
    descriptionEn: t.descriptionEn || '',
    descriptionAr: t.descriptionAr || '',
    bidBond: t.bidBond || '',
    qualifications: t.qualifications || '',
    submissionLocation: t.submissionLocation || '',
    confidence: Number(t.confidence) || 0,
  };
}

// A dedupe key for a tender row (used to merge continuation passes).
function rowKey(r) {
  return [
    (r.tenderNumber || '').trim(),
    (r.tndrNameAr || '').trim().slice(0, 40),
    (r.tndrNameEn || '').trim().toLowerCase().slice(0, 40),
  ].join('|');
}

// From possibly-truncated model text, pull every *fully closed* {...} object
// that sits inside the "tenders" array. Lets us keep the rows that made it
// through even when the response was cut off mid-JSON.
function salvageTenderObjects(text) {
  if (!text) return [];
  const anchor = text.search(/"tenders"\s*:\s*\[/);
  if (anchor === -1) return [];
  let i = text.indexOf('[', anchor) + 1;
  const n = text.length;
  const out = [];
  while (i < n) {
    while (i < n && text[i] !== '{' && text[i] !== ']') i++;
    if (i >= n || text[i] === ']') break;
    const objStart = i;
    let depth = 0, inStr = false, esc = false;
    for (; i < n; i++) {
      const ch = text[i];
      if (inStr) {
        if (esc) esc = false;
        else if (ch === '\\') esc = true;
        else if (ch === '"') inStr = false;
      } else if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) { i++; break; } }
    }
    if (depth !== 0) break; // last object was cut off
    try { out.push(JSON.parse(text.slice(objStart, i))); } catch { /* skip */ }
  }
  return out;
}

// Extract every tender from ONE image. Handles big tables by continuing the
// request whenever the model runs out of output budget (stop_reason=max_tokens),
// and salvages complete rows from a truncated tail.
async function extractImageTenders(mediaType, buffer, currentDate, label) {
  const imageBlock = {
    type: 'image',
    source: { type: 'base64', media_type: mediaType, data: buffer.toString('base64') },
  };
  const collected = [];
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
      if (key !== '||' && !collected.some((r) => rowKey(r) === key)) collected.push(row);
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
    return response.status(400).json({ error: 'No images uploaded' });

  const bad = request.files.find(
    (f) => !['image/jpeg', 'image/png', 'image/webp'].includes(f.mimetype),
  );
  if (bad) return response.status(400).json({ error: 'Unsupported format. Use JPEG, PNG, or WEBP' });

  const countryCode = (request.body.country || 'JO').toUpperCase();
  const sourceId = request.body.sourceId ? parseInt(request.body.sourceId, 10) : null;
  const currentDate = todayISO();
  const many = request.files.length > 1;

  const countryDir = path.join(dataBaseDir, countryCode, 'tenders');
  fs.mkdirSync(countryDir, { recursive: true });

  // Persist every image up front so nothing is lost even if extraction fails.
  const jobs = request.files.map((file, i) => {
    const ext = file.mimetype === 'image/png' ? 'png' : file.mimetype === 'image/webp' ? 'webp' : 'jpg';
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
function mapTenderRow(r) {
  return {
    id: Number(r.id),
    tenderNumber: r.tender_number || '',
    tndrNameEn: r.tndr_name_en || '',
    tndrNameAr: r.tndr_name_ar || '',
    country: r.country_code || '',
    categoryId: Number(r.category_id) || 0,
    entityId: Number(r.entity_id) || 0,
    entityName: r.entity_name || r.entity_name_en || '',
    entityNameAr: r.entity_name_ar || '',
    sourceId: Number(r.source_id) || 0,
    sourceName: r.source_name_en || '',
    sourceNameAr: r.source_name_ar || '',
    publishDate: r.publish_date || '',
    deadline: r.deadline || '',
    tenderPrice: r.tender_price || '',
    tenderStatus: r.tender_status || 'New',
    noticeType: r.notice_type || '',
    reviewState: r.review_state || 'Review',
    attachment: r.attachment || '',
    imageUrl: r.attachment || '',
    confidence: r.confidence || 0,
    bidBond: r.bid_bond || '',
    qualifications: r.qualifications || '',
    submissionLocation: r.submission_location || '',
    descriptionEn: r.description_en || '',
    descriptionAr: r.description_ar || '',
    uploadedAt: r.uploaded_at,
  };
}

app.get('/api/tenders', async (req, res) => {
  try {
    const conn = await getConnection();
    const result = await conn.request().query(`
      SELECT
        t.*,
        e.name_en AS entity_name_en,
        e.name_ar AS entity_name_ar,
        s.name_en AS source_name_en,
        s.name_ar AS source_name_ar
      FROM tenders t
      LEFT JOIN entities e ON t.entity_id = e.id
      LEFT JOIN sources  s ON t.source_id = s.id
      ORDER BY t.id ASC
    `);
    res.json(result.recordset.map(mapTenderRow));
  } catch (err) {
    console.error('Error fetching tenders', err);
    res.status(500).json({ error: 'Failed to fetch tenders' });
  }
});

// Match a free-text entity name to an entities row within the same region,
// creating the row when it is new, so tenders.entity_id is always populated.
async function resolveEntityId(conn, name, region) {
  const clean = (name || '').trim();
  if (!clean) return 0;
  const found = await conn.request()
    .input('n', sql.NVarChar(300), clean)
    .query('SELECT TOP 1 id FROM entities WHERE name_en = @n OR name_ar = @n ORDER BY id');
  if (found.recordset.length) return Number(found.recordset[0].id);
  const ins = await conn.request()
    .input('en', sql.NVarChar(300), clean)
    .input('ar', sql.NVarChar(300), clean)
    .input('region', sql.NVarChar(10), region || 'JO')
    .query('INSERT INTO entities (name_en, name_ar, region) OUTPUT INSERTED.id VALUES (@en, @ar, @region)');
  return Number(ins.recordset[0].id);
}

function bindTender(request, t) {
  return request
    .input('tender_number', sql.NVarChar(100), t.tenderNumber || '')
    .input('tndr_name_en', sql.NVarChar(500), t.tndrNameEn || '')
    .input('tndr_name_ar', sql.NVarChar(500), t.tndrNameAr || '')
    .input('country_code', sql.NVarChar(10), t.country || 'JO')
    .input('category_id', sql.Int, Number(t.categoryId) || 0)
    .input('entity_id', sql.Int, Number(t.entityId) || 0)
    .input('entity_name', sql.NVarChar(300), t.entityName || '')
    .input('source_id', sql.Int, Number(t.sourceId) || 0)
    .input('publish_date', sql.NVarChar(50), (t.publishDate || '').trim() || todayISO())
    .input('deadline', sql.NVarChar(50), t.deadline || '')
    .input('tender_price', sql.NVarChar(100), t.tenderPrice || '')
    .input('tender_status', sql.NVarChar(30), TENDER_STATUSES.includes(t.tenderStatus) ? t.tenderStatus : 'New')
    .input('notice_type', sql.NVarChar(120), t.noticeType || '')
    .input('review_state', sql.NVarChar(20), t.reviewState === 'Approved' ? 'Approved' : 'Review')
    .input('attachment', sql.NVarChar(500), t.attachment || '')
    .input('confidence', sql.Float, Number(t.confidence) || 0)
    .input('bid_bond', sql.NVarChar(100), t.bidBond || '')
    .input('qualifications', sql.NVarChar(sql.MAX), t.qualifications || '')
    .input('submission_location', sql.NVarChar(500), t.submissionLocation || '')
    .input('description_en', sql.NVarChar(sql.MAX), t.descriptionEn || '')
    .input('description_ar', sql.NVarChar(sql.MAX), t.descriptionAr || '');
}

app.post('/api/tenders', async (req, res) => {
  try {
    const t = req.body;
    const conn = await getConnection();

    // Link the issuing entity to an entities row (create it if new).
    if (!t.entityId && t.entityName && t.entityName.trim()) {
      t.entityId = await resolveEntityId(conn, t.entityName, t.country);
    }

    if (t.id && Number.isInteger(Number(t.id))) {
      const check = await conn.request().input('id', sql.Int, Number(t.id))
        .query('SELECT id FROM tenders WHERE id = @id');
      if (check.recordset.length > 0) {
        await bindTender(conn.request(), t)
          .input('id', sql.Int, Number(t.id))
          .query(`
            UPDATE tenders SET
              tender_number = @tender_number, tndr_name_en = @tndr_name_en, tndr_name_ar = @tndr_name_ar,
              country_code = @country_code, category_id = @category_id, entity_id = @entity_id,
              entity_name = @entity_name, source_id = @source_id, publish_date = @publish_date, deadline = @deadline,
              tender_price = @tender_price, tender_status = @tender_status, notice_type = @notice_type,
              review_state = @review_state, attachment = @attachment, confidence = @confidence,
              bid_bond = @bid_bond, qualifications = @qualifications, submission_location = @submission_location,
              description_en = @description_en, description_ar = @description_ar
            WHERE id = @id
          `);
        return res.json({ id: Number(t.id), message: 'Tender updated successfully' });
      }
    }

    const inserted = await bindTender(conn.request(), t).query(`
      INSERT INTO tenders (
        tender_number, tndr_name_en, tndr_name_ar, country_code, category_id, entity_id, entity_name, source_id,
        publish_date, deadline, tender_price, tender_status, notice_type, review_state, attachment,
        confidence, bid_bond, qualifications, submission_location, description_en, description_ar
      )
      OUTPUT INSERTED.id
      VALUES (
        @tender_number, @tndr_name_en, @tndr_name_ar, @country_code, @category_id, @entity_id, @entity_name, @source_id,
        @publish_date, @deadline, @tender_price, @tender_status, @notice_type, @review_state, @attachment,
        @confidence, @bid_bond, @qualifications, @submission_location, @description_en, @description_ar
      )
    `);
    res.status(201).json({ id: Number(inserted.recordset[0].id), message: 'Tender created successfully' });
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

app.listen(port, () => {
  console.log(`TenderJo API listening on http://localhost:${port} (model: ${CLAUDE_MODEL})`);
});

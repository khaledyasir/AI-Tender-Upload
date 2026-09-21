// Shared tender-extraction primitives — imported by server.mjs and
// bulk-process.mjs so the prompt, JSON recovery, normalisation and the DB
// write/read path live in exactly one place.
//
// Node-only (uses mssql + mammoth). The frontend keeps its own tiny copies of
// the pure helpers it needs (see src/main.tsx `isImageSrc`).

import sql from 'mssql/msnodesqlv8.js';
import mammoth from 'mammoth';

// ── Reference lists (the schema comment in db-setup.mjs mirrors these) ──────
export const TENDER_STATUSES = ['New', 'Retendering', 'Modified', 'Extended', 'Cancelled'];
export const NOTICE_TYPES = [
  'عطاء', 'مناقصة', 'استدراج عروض اسعار', 'تأهيل مسبق', 'التعبير عن الاهتمام',
  'اشعار معلومات مسبق', 'فرصة استثمارية', 'مزاد علني', 'طلب تقديم مقترح',
  'اشعار نية الارساء', 'اشعار بالارساء', 'اشعار الالغاء', 'اشعار اختبار السوق',
  'شراء خدمات', 'توقعات المشتريات', 'اشعار التوريد', 'طلب عرض سعر',
  'طلب ابداء اهتمام', 'طلب تقديم تطبيقات',
];

export const todayISO = () => new Date().toISOString().split('T')[0];

// ── Prompt ────────────────────────────────────────────────────────────────
export const extractionPrompt = (currentDate) => `You are extracting government/newspaper tender notices from a tender document (a scanned image, a PDF, or extracted document text).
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
- "publishDate": if the document shows no publish/announcement date, use "${currentDate}". Use ISO YYYY-MM-DD when possible.
- "confidence": integer 0-100, your confidence in the extraction of this row.
- If the document contains a table of tenders, every row is one tender object. A single-tender PDF is one object.
- Keep "descriptionEn", "descriptionAr" and "qualifications" concise — at most ~180 characters each.
- One object per distinct tender in the image. Return NOTHING except the JSON.`;

// ── Model-output recovery ─────────────────────────────────────────────────
// Pull a { "tenders": [...] } object out of the model text, tolerating
// ```json fences or leading/trailing prose.
export function parseTendersJson(text) {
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

// From possibly-truncated model text, pull every *fully closed* {...} object
// that sits inside the "tenders" array. Keeps the rows that made it through
// even when the response was cut off mid-JSON.
export function salvageTenderObjects(text) {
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

// A dedupe key for a raw model row (used to merge continuation passes).
export function rowKey(r) {
  return [
    (r.tenderNumber || '').trim(),
    (r.tndrNameAr || '').trim().slice(0, 40),
    (r.tndrNameEn || '').trim().toLowerCase().slice(0, 40),
  ].join('|');
}

// Coerce a raw model row into the stable field set the DB + UI expect.
export function normaliseTender(t, currentDate) {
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

// ── Upload → Claude content block ─────────────────────────────────────────
export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
export const DOCX_TYPE = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const EXT_BY_TYPE = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
  'application/pdf': 'pdf', [DOCX_TYPE]: 'docx', 'text/plain': 'txt',
};
// A stored attachment is renderable as an <img> only when it's a local image
// file. Mirrored (as a string literal) by `isImageSrc` in src/main.tsx.
export const IMG_PATH_RE = /^\/data\/.*\.(png|jpe?g|webp|gif)$/i;

function parseJsonArray(raw) {
  try {
    const v = JSON.parse(raw || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

// Images and PDFs go to Claude natively; .docx is converted to text; .doc is
// not supported by the API.
export async function sourceBlockFor(mediaType, buffer) {
  if (IMAGE_TYPES.includes(mediaType))
    return { type: 'image', source: { type: 'base64', media_type: mediaType, data: buffer.toString('base64') } };
  if (mediaType === 'application/pdf')
    return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buffer.toString('base64') } };
  if (mediaType === DOCX_TYPE) {
    const { value } = await mammoth.extractRawText({ buffer });
    if (!value || !value.trim()) throw new Error('the Word document had no readable text');
    return { type: 'text', text: `TENDER DOCUMENT (extracted text):\n\n${value.trim()}` };
  }
  if (mediaType === 'text/plain')
    return { type: 'text', text: `TENDER DOCUMENT:\n\n${buffer.toString('utf8').trim()}` };
  throw new Error(`unsupported file type "${mediaType}" — use an image, PDF, .docx, or .txt`);
}

// ── DB write / read path ─────────────────────────────────────────────────
// Match a free-text entity name to an entities row (create it if new) so
// tenders.entity_id is always populated.
export async function resolveEntityId(conn, name, region) {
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

// Columns written by both insert and update, in one place.
const TENDER_COLS = [
  'tender_number', 'tndr_name_en', 'tndr_name_ar', 'country_code', 'category_id',
  'entity_id', 'entity_name', 'source_id', 'publish_date', 'deadline', 'tender_price',
  'tender_status', 'notice_type', 'review_state', 'attachment', 'attachment_urls', 'notes', 'source_url',
  'confidence', 'bid_bond', 'qualifications', 'submission_location',
  'description_en', 'description_ar',
];

export function bindTender(request, t) {
  return request
    .input('tender_number', sql.NVarChar(100), t.tenderNumber || '')
    .input('tndr_name_en', sql.NVarChar(500), t.tndrNameEn || '')
    .input('tndr_name_ar', sql.NVarChar(500), t.tndrNameAr || '')
    .input('country_code', sql.NVarChar(10), t.country || 'JO')
    .input('category_id', sql.Int, Number(t.categoryId) || 0)
    .input('entity_id', sql.Int, Number(t.entityId) || 0)
    .input('entity_name', sql.NVarChar(300), t.entityName || '')
    .input('source_id', sql.Int, Number(t.sourceId) || 0)
    .input('publish_date', sql.NVarChar(50), (t.publishDate || '').trim())
    .input('deadline', sql.NVarChar(50), t.deadline || '')
    .input('tender_price', sql.NVarChar(100), t.tenderPrice || '')
    .input('tender_status', sql.NVarChar(30), TENDER_STATUSES.includes(t.tenderStatus) ? t.tenderStatus : 'New')
    .input('notice_type', sql.NVarChar(120), t.noticeType || '')
    .input('review_state', sql.NVarChar(20), t.reviewState === 'Approved' ? 'Approved' : 'Review')
    .input('attachment', sql.NVarChar(500), t.attachment || '')
    .input('attachment_urls', sql.NVarChar(sql.MAX), JSON.stringify(Array.isArray(t.attachmentUrls) ? t.attachmentUrls : []))
    .input('notes', sql.NVarChar(sql.MAX), t.notes || '')
    .input('source_url', sql.NVarChar(1000), t.sourceUrl || '')
    .input('confidence', sql.Float, Number(t.confidence) || 0)
    .input('bid_bond', sql.NVarChar(100), t.bidBond || '')
    .input('qualifications', sql.NVarChar(sql.MAX), t.qualifications || '')
    .input('submission_location', sql.NVarChar(500), t.submissionLocation || '')
    .input('description_en', sql.NVarChar(sql.MAX), t.descriptionEn || '')
    .input('description_ar', sql.NVarChar(sql.MAX), t.descriptionAr || '');
}

// Find an existing tender that `t` (an id-less create) would duplicate: same
// number in the same country, or — with no number — same Arabic title + entity.
// Returns the existing id, or 0. `conn` may be a pool or a transaction.
export async function findDuplicateTender(conn, t) {
  const num = (t.tenderNumber || '').trim();
  const titleAr = (t.tndrNameAr || '').trim();
  if (num) {
    const hit = await conn.request()
      .input('c', sql.NVarChar(10), t.country || 'JO')
      .input('n', sql.NVarChar(100), num)
      .query('SELECT TOP 1 id FROM tenders WHERE country_code = @c AND tender_number = @n ORDER BY id');
    return Number(hit.recordset[0]?.id) || 0;
  }
  if (titleAr) {
    const hit = await conn.request()
      .input('c', sql.NVarChar(10), t.country || 'JO')
      .input('e', sql.Int, Number(t.entityId) || 0)
      .input('ar', sql.NVarChar(500), titleAr)
      .query('SELECT TOP 1 id FROM tenders WHERE country_code = @c AND entity_id = @e AND tndr_name_ar = @ar ORDER BY id');
    return Number(hit.recordset[0]?.id) || 0;
  }
  return 0;
}

// INSERT a tender, returning its new id.
export async function insertTender(conn, t) {
  const cols = TENDER_COLS.join(', ');
  const vals = TENDER_COLS.map((c) => '@' + c).join(', ');
  const res = await bindTender(conn.request(), t)
    .query(`INSERT INTO tenders (${cols}) OUTPUT INSERTED.id VALUES (${vals})`);
  return Number(res.recordset[0].id);
}

// UPDATE an existing tender row in place.
export async function updateTender(conn, id, t) {
  const setClause = TENDER_COLS.map((c) => `${c} = @${c}`).join(', ');
  await bindTender(conn.request(), t)
    .input('id', sql.Int, Number(id))
    .query(`UPDATE tenders SET ${setClause} WHERE id = @id`);
}

// Shape a joined tenders row for the API.
export function mapTenderRow(r) {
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
    attachmentUrls: parseJsonArray(r.attachment_urls),
    notes: r.notes || '',
    sourceUrl: r.source_url || '',
    imageUrl: IMG_PATH_RE.test(r.attachment || '') ? r.attachment : '',
    confidence: r.confidence || 0,
    bidBond: r.bid_bond || '',
    qualifications: r.qualifications || '',
    submissionLocation: r.submission_location || '',
    descriptionEn: r.description_en || '',
    descriptionAr: r.description_ar || '',
    uploadedAt: r.uploaded_at,
  };
}

// Fetch one tender by id, shaped like the API rows (camelCase). Returns null if
// it's gone. `conn` may be a pool or a transaction.
export async function getTenderById(conn, id) {
  const r = await conn.request().input('id', sql.Int, Number(id))
    .query('SELECT * FROM tenders WHERE id = @id');
  return r.recordset.length ? mapTenderRow(r.recordset[0]) : null;
}

// Decide whether a freshly-scraped tender is a meaningful change to one already
// on file (same number/title). Only a few fields matter for "re-review":
// deadline, price, notice type — plus an explicit cancellation. Returns
// { changed:false } or { changed:true, status, fields }.
const CANCEL_RE = /الغاء|إلغاء|ملغا|cancell?ed|cancellation/i;
export function diffTender(existing, incoming) {
  const s = (v) => (v || '').toString().trim();
  const fields = [];
  if (s(incoming.deadline) && s(incoming.deadline) !== s(existing.deadline)) fields.push('deadline');
  if (s(incoming.tenderPrice) && s(incoming.tenderPrice) !== s(existing.tenderPrice)) fields.push('tenderPrice');
  if (
    s(incoming.noticeType) && s(incoming.noticeType) !== 'عطاء' &&
    s(incoming.noticeType) !== s(existing.noticeType)
  ) fields.push('noticeType');

  const cancelled = incoming.tenderStatus === 'Cancelled' || CANCEL_RE.test(s(incoming.noticeType));
  if (!fields.length && !cancelled) return { changed: false };

  let status = 'Modified';
  if (cancelled) status = 'Cancelled';
  else if (fields.length === 1 && fields[0] === 'deadline') {
    const oldMs = Date.parse(s(existing.deadline).slice(0, 10));
    const newMs = Date.parse(s(incoming.deadline).slice(0, 10));
    if (!Number.isNaN(oldMs) && !Number.isNaN(newMs) && newMs > oldMs) status = 'Extended';
  }
  return { changed: true, status, fields };
}

// Schema + reference-data live in ./schema.mjs and ./reference-data.mjs; the DB
// connection (which applies them) lives in ./db.mjs. Re-export for callers that
// only import from here.
export { applySchema, applySchema as ensureSchema } from './schema.mjs';

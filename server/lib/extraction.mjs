// Shared tender-extraction primitives, imported by server/index.mjs and
// bulk-process.mjs so the prompt, JSON recovery, normalisation and the DB
// write/read path live in exactly one place.
//
// Node-only (uses mssql + mammoth). The frontend keeps its own tiny copies of
// the pure helpers it needs (see src/main.tsx `isImageSrc`).

import { isMiscCategory } from './misc-categories.mjs';
import sql from 'mssql/msnodesqlv8.js';
import mammoth from 'mammoth';
import { promptLists, resolveEntity } from './matching.mjs';

// ── Reference lists (the schema comment in scripts/db/setup.mjs mirrors these) ──────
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
// The closed ID lists (ad types + categories) travel in the SYSTEM message -
// see `systemPrompt`, so they are prompt-cached across the many calls of a batch.
export const SYSTEM_BASE =
  'You are a precise data-extraction engine. You reply with exactly one valid JSON object and no other text.';
export const systemPrompt = (refs) => SYSTEM_BASE + (refs ? promptLists(refs) : '');

export const extractionPrompt = (currentDate, refs) => `You are extracting government/newspaper tender notices from a tender document (a scanned image, a PDF, or extracted document text).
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
      "adTypeId": 0,
      "categoryIds": [],
      "entity": "",
      "entityEn": "",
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
${refs
    ? `- "adTypeId": ONE id from the AD TYPES list in the system message (the notice's kind). If none fits, use the id for a plain tender / invitation for bid.
- "categoryIds": 1-5 ids from the CATEGORIES list in the system message, the most specific sub-categories that describe what is being procured. Never invent an id.`
    : `- "adTypeId": use 0. "categoryIds": use [].`}
- "entity": the issuing organisation EXACTLY as written in the document (its official name, not a summary). "entityEn": its English name (translate/transliterate if the document is Arabic-only). Do not shorten or abbreviate either.
- "publishDate": if the document shows no publish/announcement date, use "${currentDate}". Use ISO YYYY-MM-DD when possible.
- "confidence": integer 0-100, your confidence in the extraction of this row.
- If the document contains a table of tenders, every row is one tender object. A single-tender PDF is one object.
- Keep "descriptionEn", "descriptionAr" and "qualifications" concise, at most ~180 characters each.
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
    adTypeId: Number(t.adTypeId) || 0,
    categoryIds: Array.isArray(t.categoryIds) ? t.categoryIds : [],
    entity: t.entity || '',
    entityEn: t.entityEn || '',
    entityName: t.entityName || t.entity || t.entityEn || '',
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
  throw new Error(`unsupported file type "${mediaType}", use an image, PDF, .docx, or .txt`);
}

// ── DB write / read path ─────────────────────────────────────────────────
// Match a free-text entity name to an entities row so tenders.entity_id is
// populated. Normalised name matching (lib/matching.mjs), a new "pending" row
// is created only when nothing close exists in the live publisher list.
export const resolveEntityId = resolveEntity;

// Columns written by both insert and update, in one place.
const TENDER_COLS = [
  'tender_number', 'tndr_name_en', 'tndr_name_ar', 'country_code', 'category_id',
  'entity_id', 'entity_name', 'source_id', 'publish_date', 'deadline', 'tender_price',
  'tender_status', 'notice_type', 'review_state', 'attachment', 'attachment_urls', 'notes', 'source_url',
  'confidence', 'bid_bond', 'qualifications', 'submission_location',
  'description_en', 'description_ar', 'ad_type_id',
];

// 1..10 unique positive ids; the first is the primary (tenders.category_id).
export function categoryIdsOf(t) {
  const raw = Array.isArray(t.categoryIds) ? t.categoryIds : t.categoryId ? [t.categoryId] : [];
  return [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0 && !isMiscCategory(n)))].slice(0, 10);
}

export function bindTender(request, t) {
  return request
    .input('tender_number', sql.NVarChar(100), t.tenderNumber || '')
    .input('tndr_name_en', sql.NVarChar(500), t.tndrNameEn || '')
    .input('tndr_name_ar', sql.NVarChar(500), t.tndrNameAr || '')
    .input('country_code', sql.NVarChar(10), t.country || 'JO')
    .input('category_id', sql.Int, categoryIdsOf(t)[0] || 0)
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
    .input('description_ar', sql.NVarChar(sql.MAX), t.descriptionAr || '')
    .input('ad_type_id', sql.Int, Number(t.adTypeId) || 0)
    .input('approved_by', sql.NVarChar(50), String(t.approvedBy || '').slice(0, 50));
}

// Replace a tender's category links (PDF: CMS_Tender_Category).
export async function setTenderCategories(conn, id, ids) {
  await conn.request()
    .input('id', sql.Int, Number(id))
    .input('j', sql.NVarChar(sql.MAX), JSON.stringify(ids))
    .query(`DELETE FROM tender_categories WHERE tender_id = @id;
            INSERT INTO tender_categories (tender_id, category_id)
            SELECT DISTINCT @id, c.id FROM categories c
            JOIN OPENJSON(@j) o ON c.id = CAST(o.value AS INT) WHERE c.id > 0;`);
}

// Attach `categoryIds` to already-mapped tender rows (one query for the lot).
export async function withCategories(conn, rows) {
  if (!rows.length) return rows;
  const r = await conn.request()
    .input('j', sql.NVarChar(sql.MAX), JSON.stringify(rows.map((t) => t.id)))
    .query(`SELECT tender_id, category_id FROM tender_categories
            WHERE tender_id IN (SELECT CAST(value AS INT) FROM OPENJSON(@j)) ORDER BY category_id`);
  const by = new Map();
  for (const x of r.recordset) {
    const k = Number(x.tender_id);
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(Number(x.category_id));
  }
  for (const t of rows) {
    const ids = by.get(t.id) || [];
    // keep the primary first
    t.categoryIds = t.categoryId && ids.includes(t.categoryId) ? [t.categoryId, ...ids.filter((c) => c !== t.categoryId)] : ids;
  }
  return rows;
}

// Find an existing tender that `t` (an id-less create) would duplicate: same
// number in the same country, or, with no number, same Arabic title + entity.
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
    .query(`INSERT INTO tenders (${cols}, approved_at, approved_by)
            OUTPUT INSERTED.id
            VALUES (${vals}, CASE WHEN @review_state = 'Approved' THEN GETDATE() ELSE '1900-01-01' END,
                    CASE WHEN @review_state = 'Approved' THEN @approved_by ELSE '' END)`);
  const id = Number(res.recordset[0].id);
  await setTenderCategories(conn, id, categoryIdsOf(t));
  return id;
}

// UPDATE an existing tender row in place. approved_at/by are stamped only on
// the Review -> Approved transition (the SET expressions read the OLD row).
export async function updateTender(conn, id, t) {
  const setClause = TENDER_COLS.map((c) => `${c} = @${c}`).join(', ');
  await bindTender(conn.request(), t)
    .input('id', sql.Int, Number(id))
    .query(`UPDATE tenders SET ${setClause},
              approved_at = CASE WHEN @review_state <> 'Approved' THEN '1900-01-01'
                                 WHEN review_state = 'Approved' THEN approved_at ELSE GETDATE() END,
              approved_by = CASE WHEN @review_state <> 'Approved' THEN ''
                                 WHEN review_state = 'Approved' THEN approved_by ELSE @approved_by END,
              updated_at = GETDATE()
            WHERE id = @id`);
  await setTenderCategories(conn, id, categoryIdsOf(t));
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
    categoryIds: [],
    adTypeId: Number(r.ad_type_id) || 0,
    entityId: Number(r.entity_id) || 0,
    entityLiveId: Number(r.entity_live_id) || 0,
    sourceLiveId: Number(r.source_live_id) || 0,
    approvedAt: r.approved_at && new Date(r.approved_at).getFullYear() > 1901 ? r.approved_at : '',
    exportedAt: r.exported_at && new Date(r.exported_at).getFullYear() > 1901 ? r.exported_at : '',
    liveTenderId: Number(r.live_tender_id) || 0,
    entityName: r.entity_name || r.entity_name_en || '',
    entityNameAr: r.entity_name_ar || '',
    entityNameEn: r.entity_name_en || '',
    entityTypeId: Number(r.entity_type_id) || 0,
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
  if (!r.recordset.length) return null;
  const [row] = await withCategories(conn, [mapTenderRow(r.recordset[0])]);
  return row;
}

// Decide whether a freshly-scraped tender is a meaningful change to one already
// on file (same number/title). Only a few fields matter for "re-review":
// deadline, price, notice type, plus an explicit cancellation. Returns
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

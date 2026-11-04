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
- A newspaper or magazine issue: read EVERY page, including the classified / announcements / tenders pages, small boxed ads and the back pages. "publishDate" is then the issue date printed in the paper's header (e.g. "الثلاثاء 3 تشرين الثاني 2026" → 2026-11-03), for every row.
- WHAT COUNTS AS A TENDER ROW: an invitation to bid or to make an offer: tender / RFQ / RFP / EOI / auction, a call to rent or lease property or a canteen/cafeteria to the entity, and also its extension, amendment, re-tender, award or cancellation notice (عطاء، مناقصة، طرح عطاء، تمديد طرح عطاء، دعوة لتقديم عروض، استئجار، تأجير، مزايدة).
- NEVER a row: a general-meeting invitation (دعوة عامة / اجتماع الهيئة العامة), a capital increase / share registration / dividend / liquidation (تصفية) / company-registration / trade-name notice, a court summons or bailiff / enforcement notice (تبليغ، تنفيذ، محكمة), a land-use / planning / zoning / objection notice (تنظيم، تخطيط، اعتراض، تغيير تصنيف), a job vacancy, an obituary, a news article, a headline, a product ad, the newspaper's own name or masthead. Skip these silently.
- ONE ROW PER TENDER: when one notice lists several tenders (a table, or numbered items 1, 2, 3...), return a separate object for EACH, with that tender's own number, subject, price and dates, and the same issuing entity. Never merge them into one row and never invent a row that is not printed.
- "tenderNumber": copy it exactly as printed, in the order it is READ (Arabic is read from the RIGHT end first), with its letters, slashes and year, converting Arabic-Indic digits (٠١٢٣٤٥٦٧٨٩) to 0-9. Printed "(١٨٣/ع م/أنظمة/٢٠٢٦)" → "183/ع م/أنظمة/2026"; printed "ع س ش/٨٣/٢٠٢٦" → "ع س ش/83/2026". Look at every digit closely, small print confuses ٢ with ٣, ٤ with ٦ and ٧ with ٨. Leave it empty only if the notice prints none. Do not use the page number, the issue number or a phone number.
- "deadline": the last day to SUBMIT / deposit the offers (ايداع العروض، تقديم العروض، تعاد المناقصات بواسطة الظرف المختوم، الإغلاق), as YYYY-MM-DD; in an extension notice the new, later date. It is NOT the last day to buy or collect the tender documents (بيع العطاء / شراء النسخة), nor the last day for questions (الاستفسارات), nor a site-visit date. A notice that gives only "one week from publication" has no deadline date: leave it empty. If several dates are given for one tender, pick the offers-submission one; if it is unclear, leave it empty rather than guess. Example: "بيع دعوة العطاء لغاية ... الاثنين الموافق 2026/11/23 وتعاد المناقصات بواسطة الظرف المختوم قبل الساعة 1300 من يوم الثلاثاء الموافق 2026/11/24" → deadline 2026-11-24 (the 23rd is only the end of the sale of documents). A notice that prints no submission date has an EMPTY deadline.
- "tenderPrice": the fee for the tender documents, with its currency (e.g. "75 JOD"); empty when no fee is printed.
- A row's subject must say WHAT is procured, rented or built. A table column heading, a table cell label (such as "specialised companies in this field", a category, a class), a place or an entity name alone is NOT a subject: never return it as a row. In a table each tender is one table row: use that row's own number, subject, fee and dates. The conditions and instructions printed under a notice (a website to visit, documents to bring, where to deposit, how many times it is advertised) are not tenders and never a subject: the subject is the line after "اسم العطاء" / the title of the notice.
- "tndrNameAr" is the subject exactly as printed in Arabic, "tndrNameEn" its English translation, both naming WHAT is being procured, never the entity.
- If the document holds no tender notice at all, return {"tenders":[]}. Return NOTHING except the JSON.`;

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

// Second look at a page, sent after the first answer: the model re-reads the document and corrects its own list.
export const REVIEW_PROMPT = `REVIEW. Look at the document again and check the rows you returned, one by one, against what is actually printed. Return the COMPLETE corrected list in the same JSON shape {"tenders":[...]}:
1. Split any row that covers several tenders (a table, or numbered items) into one row per tender, each with its own number, subject, price and dates.
2. Add any tender notice that is printed but missing from your list.
3. Remove any row that is not an invitation to bid / make an offer / rent (company registration, trade name, capital, meeting, court, planning, news...) and any duplicate of the same tender.
4. Re-read each tender number, deadline, fee and subject in the printed text and correct any mistake or bad translation.
Never invent anything that is not printed. Return NOTHING except the JSON.`;

export const dupKey = (s) => String(s || '').replace(/[\s\p{P}\p{M}]+/gu, '').toLowerCase();
// two printed numbers that differ by one character only (a misread digit such as 82 / 83) are the same number read twice
const nearNumber = (a, b) => !!a && !!b && a.length === b.length && [...a].filter((c, i) => c !== b[i]).length <= 1;

const wordSet = (s) => new Set(String(s || '').replace(/[\p{P}\p{M}]/gu, ' ').toLowerCase().split(/\s+/).filter((w) => w.length > 2));
const jaccard = (a, b) => {
  const x = wordSet(a), y = wordSet(b);
  if (!x.size || !y.size) return null; // nothing to compare
  let k = 0;
  for (const w of x) if (y.has(w)) k++;
  // a subject cut short by the edge of a picture ("شراء المواد اللازمة لتحديث نظام المناداة في") sits wholly inside the full one
  if (Math.min(x.size, y.size) >= 5 && k / Math.min(x.size, y.size) >= 0.9) return 0.8;
  return k / (x.size + y.size - k);
};
/** How alike two rows' subjects are, 0..1 (null when one has no subject). The better of the Arabic and the English title. */
const subjectSim = (a, b) => {
  const s = [jaccard(a.tndrNameAr, b.tndrNameAr), jaccard(a.tndrNameEn, b.tndrNameEn)].filter((v) => v != null);
  return s.length ? Math.max(...s) : null;
};
// same number, one digit apart (a misread digit), or one a cut-short copy of the other ("183/ع م" of "183/ع م/أنظمة/2026")
const compatibleNumbers = (a, b) => a === b || nearNumber(a, b) || (Math.min(a.length, b.length) >= 4 && (a.includes(b) || b.includes(a)));

/**
 * Merge rows that are the same tender read several times (overlapping pictures, a first list and its review). Every field of the
 * merged row is the value most copies agree on (ties go to the fullest copy), a number cut short counts as a vote for the full one.
 * Two rows with clearly different printed numbers, or different subjects, are never merged.
 */
/** The AI itself said it could not read the subject ("الموضوع غير واضح", "subject not visible"): such a row is a fragment, never a tender. */
export const isUnclearRow = (r) => /غير\s+(?:واضح|ظاهر|مقروء)|not\s+(?:fully\s+)?(?:visible|clear|legible)|unclear|cut\s*off|illegible/i.test(`${r.tndrNameAr || ''} ${r.tndrNameEn || ''}`);

export function mergeDuplicateRows(rows) {
  const filled = (r) => Object.values(r).filter((v) => (Array.isArray(v) ? v.length : v !== '' && v != null)).length;
  const groups = [];
  for (const r of [...rows].sort((a, b) => filled(b) - filled(a))) { // fullest first: it wins ties
    const num = dupKey(r.tenderNumber);
    const hit = groups.find((g) => {
      const on = dupKey(g[0].tenderNumber);
      const sim = subjectSim(r, g[0]);
      if (num && on) return compatibleNumbers(num, on) && (sim == null || sim >= (num === on ? 0.3 : 0.6));
      return sim != null && sim >= 0.6;
    });
    if (hit) hit.push(r); else groups.push([r]);
  }
  const isEmpty = (v) => v === '' || v == null || (Array.isArray(v) && !v.length);
  return groups.map((g) => {
    const out = { ...g[0] };
    for (const k of new Set(g.flatMap((r) => Object.keys(r)))) {
      const vals = g.map((r) => r[k]).filter((v) => !isEmpty(v));
      if (!vals.length) { out[k] = g[0][k]; continue; }
      if (k === 'tenderNumber') {
        const keyed = vals.map((v) => ({ v, key: dupKey(v) }));
        const score = (c) => keyed.filter((o) => o.key === c.key || nearNumber(o.key, c.key) || (o.key.length >= 4 && c.key.includes(o.key))).length;
        out[k] = keyed.sort((a, b) => score(b) - score(a) || b.key.length - a.key.length)[0].v;
        continue;
      }
      const tally = new Map();
      for (const v of vals) { const key = JSON.stringify(v); const t = tally.get(key) || { v, n: 0 }; t.n++; tally.set(key, t); }
      out[k] = [...tally.values()].sort((a, b) => b.n - a.n)[0].v; // Map keeps insertion order, so a tie keeps the fullest copy's value
    }
    return out;
  });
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
    .input('run_log', sql.NVarChar(200), String(t.runLog || '').slice(0, 200))
    .input('run_dates', sql.NVarChar(60), String(t.runDates || '').slice(0, 60))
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
    .query(`INSERT INTO tenders (${cols}${hasRunLog() ? ', run_log, run_dates' : ''}, approved_at, approved_by)
            OUTPUT INSERTED.id
            VALUES (${vals}${hasRunLog() ? ', @run_log, @run_dates' : ''}, CASE WHEN @review_state = 'Approved' THEN GETDATE() ELSE '1900-01-01' END,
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
    runLog: r.run_log || '',
    runDates: r.run_dates || '',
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
import { hasRunLog } from './schema.mjs';

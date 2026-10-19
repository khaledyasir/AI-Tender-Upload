// Name matching against the live TENDERGlobal reference lists.
//
// Every ingest path (image upload, URL extract, scheduled scrape, bulk script)
// and the review-modal search box go through here, so "match case names" means
// the same thing everywhere: normalise -> compare -> resolve to a row ID.
//
//  - normName():   Arabic/English-insensitive form (hamza/alef/yaa/taa-marbuta,
//                  diacritics, tatweel, digits, punctuation, "al-" prefix).
//  - bestMatches(): token-overlap score, same-country rows preferred.
//  - applyRefs():  fills entityId / adTypeId / categoryIds on an extracted tender.
//  - promptLists(): the closed ID lists handed to Claude so it picks real IDs.
//
// Reference rows are cached in memory (5 min), 8k publishers must not be
// re-read per tender. Anything that writes reference rows calls invalidateRefs().

import { isMiscCategory } from './misc-categories.mjs';
import sql from 'mssql/msnodesqlv8.js';

// ── Normalisation ──────────────────────────────────────────────────────────
const DIACRITICS = /[ً-ٰٟـ]/g; // tashkeel + tatweel
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const STOP = new Set(['the', 'of', 'and', 'for', 'in', 'at', 'to', 'co', 'ltd', 'llc', 'inc', 'و', 'في', 'ل']);

export function normName(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(DIACRITICS, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)))
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Tokens for overlap scoring: stop-words dropped, Arabic definite article "ال"
// stripped so "الجامعة" and "جامعة" line up.
export function tokens(norm) {
  return norm
    .split(' ')
    .map((w) => (w.length > 3 && w.startsWith('ال') ? w.slice(2) : w))
    .filter((w) => w && !STOP.has(w));
}

const pack = (name) => {
  const n = normName(name);
  const t = tokens(n);
  return { n, t: new Set(t), compact: t.join('') };
};

// 1 = identical after normalisation, else Dice coefficient over tokens.
function score(a, b) {
  if (!a.n || !b.n) return 0;
  if (a.n === b.n) return 1;
  if (a.compact && a.compact === b.compact) return 0.98; // "al rai" vs "alrai"
  if (!a.t.size || !b.t.size) return 0;
  let hit = 0;
  for (const w of a.t) if (b.t.has(w)) hit++;
  return (2 * hit) / (a.t.size + b.t.size);
}

// ── Reference cache ────────────────────────────────────────────────────────
let cache = null;
let cacheAt = 0;
const TTL_MS = 5 * 60 * 1000;
export const invalidateRefs = () => { cache = null; };

// Shape a converted live-reference JSON row ({id, nameEn, nameAr, region}) like a DB row.
export const refRow = (r) => ({
  id: Number(r.id), en: r.nameEn || '', ar: r.nameAr || '', region: (r.region || '').toUpperCase(),
  _en: pack(r.nameEn), _ar: pack(r.nameAr),
});

const shape = (r) => ({
  id: Number(r.id),
  en: r.name_en || '',
  ar: r.name_ar || '',
  region: (r.region || '').toUpperCase(),
  liveId: Number(r.live_id) || 0,
  typeId: Number(r.type_id) || 0,
  _en: pack(r.name_en),
  _ar: pack(r.name_ar),
});

export async function loadRefs(conn) {
  if (cache && Date.now() - cacheAt < TTL_MS) return cache;
  // Sequential on purpose: `conn` may be a transaction, which runs one request at a time.
  const pub = await conn.request().query('SELECT id, name_en, name_ar, region, live_id, type_id FROM entities WHERE id > 0');
  const src = await conn.request().query('SELECT id, name_en, name_ar, region, live_id FROM sources WHERE id > 0');
  const cat = await conn.request().query('SELECT id, name_en, name_ar, parent_id FROM categories WHERE id > 0 ORDER BY sort_order, id');
  const ad = await conn.request().query('SELECT id, name_en, name_ar FROM ad_types ORDER BY id');
  cache = {
    publishers: pub.recordset.map(shape),
    resources: src.recordset.map(shape),
    categories: cat.recordset.map((r) => ({ id: Number(r.id), en: r.name_en, ar: r.name_ar, parentId: Number(r.parent_id) || 0 })),
    adTypes: ad.recordset.map((r) => ({ id: Number(r.id), en: r.name_en, ar: r.name_ar, _ar: pack(r.name_ar), _en: pack(r.name_en) })),
  };
  cacheAt = Date.now();
  return cache;
}

// ── Matching ───────────────────────────────────────────────────────────────
// Rank `rows` against any of the candidate `names`. Rows from the tender's own
// country (or country-less rows) win ties; other countries are only suggested.
// "Global" tenders (WW / the live Country_Code 'global') are for everyone, so they
// are not scoped to one country: every publisher / source is a candidate.
export const scope = (region) => {
  const r = String(region || '').toUpperCase();
  return r === 'WW' || r === 'GLOBAL' ? '' : r;
};

// A row with no country, or marked WW (global), belongs to every country.
const isEveryone = (r) => !r.region || r.region === 'WW';

export function bestMatches(rows, names, region = '', limit = 5) {
  const qs = names.map(pack).filter((q) => q.n);
  if (!qs.length) return [];
  const rg = scope(region);
  const out = [];
  for (const r of rows) {
    let s = 0;
    for (const q of qs) s = Math.max(s, score(q, r._ar), score(q, r._en));
    if (s < 0.5) continue;
    const local = !rg || isEveryone(r) || r.region === rg;
    out.push({ row: r, score: s, local });
  }
  out.sort((a, b) => b.score - a.score || Number(b.local) - Number(a.local));
  return out.slice(0, limit);
}

export const AUTO_LINK = 0.9;

// The single best same-country row that is close enough to link without asking.
export function autoMatch(rows, names, region) {
  const top = bestMatches(rows, names, region, 3).filter((m) => m.local && m.score >= AUTO_LINK);
  return top.length ? top[0].row : null;
}

// Type-ahead search for the review-modal dropdowns: prefix/substring first,
// token overlap as the fallback. Empty query = alphabetical page.
export function searchRows(rows, q, region = '', limit = 30) {
  const rg = scope(region);
  const pool = rg ? rows.filter((r) => isEveryone(r) || r.region === rg) : rows;
  const nq = normName(q);
  if (!nq) return [...pool].sort((a, b) => (a.en || a.ar).localeCompare(b.en || b.ar)).slice(0, limit);
  const qp = pack(q);
  const scored = [];
  for (const r of pool) {
    let s = 0;
    for (const f of [r._ar, r._en]) {
      if (!f.n) continue;
      if (f.n.startsWith(nq)) s = Math.max(s, 1);
      else if (f.t.size && [...f.t].some((w) => w.startsWith(nq))) s = Math.max(s, 0.9);
      else if (f.n.includes(nq)) s = Math.max(s, 0.8);
      else s = Math.max(s, score(qp, f) * 0.7);
    }
    if (s >= 0.35) scored.push({ r, s });
  }
  scored.sort((a, b) => b.s - a.s);
  return scored.slice(0, limit).map((x) => x.r);
}

// ── Prompt lists (closed vocabularies for Claude) ──────────────────────────
export function promptLists(refs) {
  const ad = refs.adTypes.map((a) => `${a.id}|${a.en}|${a.ar}`).join('\n');
  const parents = refs.categories.filter((c) => !c.parentId && !isMiscCategory(c.id)); // Claude is never offered "Miscellaneous"
  const cat = parents
    .map((p) => {
      const subs = refs.categories.filter((c) => c.parentId === p.id).map((c) => `  ${c.id}|${c.en}|${c.ar}`);
      return [`${p.id}|${p.en}|${p.ar}`, ...subs].join('\n');
    })
    .join('\n');
  return (
    `\n\nREFERENCE LISTS, answer with the numeric IDs from these lists only (format id|English|Arabic).\n` +
    `AD TYPES (adTypeId, pick exactly one; the notice's kind, e.g. tender/RFQ/RFP/auction/award):\n${ad}\n\n` +
    `CATEGORIES (categoryIds, pick 1 to 5 of the most specific matches; use an indented sub-category whenever one fits, ` +
    `a top-level id only when no sub-category does; never invent an id):\n${cat}\n`
  );
}

// ── Apply to an extracted / edited tender ──────────────────────────────────
const ids = (v) => (Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isInteger(n) && n > 0);

// Validate/complete the reference fields on `t` in place. Never throws on a
// miss, a name that can't be matched stays unlinked for a human to pick.
export function applyRefs(refs, t) {
  const region = (t.country || '').toUpperCase();

  // Publisher
  if (!Number(t.entityId)) {
    const names = [t.entityName, t.entity, t.entityEn, t.entityAr].filter(Boolean);
    const hit = names.length ? autoMatch(refs.publishers, names, region) : null;
    if (hit) {
      t.entityId = hit.id;
      t.entityName = hit.ar || hit.en;
    }
  }

  // Ad type: trust a valid id, else derive it from the Arabic/English notice text.
  const valid = new Set(refs.adTypes.map((a) => a.id));
  let ad = Number(t.adTypeId);
  if (!valid.has(ad)) {
    ad = 0;
    if (t.noticeType) {
      const q = pack(t.noticeType);
      let best = 0;
      for (const a of refs.adTypes) {
        const s = Math.max(score(q, a._ar), score(q, a._en));
        if (s > best && s >= 0.8) { best = s; ad = a.id; }
      }
    }
  }
  t.adTypeId = ad;
  const adRow = refs.adTypes.find((a) => a.id === ad);
  if (adRow) t.noticeType = adRow.ar;

  // Categories: 1..10 unique valid ids; categoryId stays the primary (first).
  const cats = new Set(refs.categories.map((c) => c.id));
  // An explicit list (even empty) is authoritative; categoryId is only a fallback for older callers.
  const wanted = Array.isArray(t.categoryIds) ? t.categoryIds : [t.categoryId];
  const list = [...new Set(ids(wanted))].filter((c) => cats.has(c) && !isMiscCategory(c)).slice(0, 10);
  t.categoryIds = list;
  t.categoryId = list[0] || 0;
  fillDeadline(t);
  return t;
}

// Resolve the country-scoped entity id for a free-text name, creating a
// "pending" row (live_id 0) only when nothing close exists.
export async function resolveEntity(conn, name, region) {
  const clean = String(name || '').trim();
  if (!clean) return 0;
  const refs = await loadRefs(conn);
  const hit = autoMatch(refs.publishers, [clean], region);
  if (hit) return hit.id;
  const ins = await conn.request()
    .input('en', sql.NVarChar(300), clean.slice(0, 300))
    .input('ar', sql.NVarChar(300), clean.slice(0, 300))
    .input('region', sql.NVarChar(10), (region || 'JO').toUpperCase())
    .query('INSERT INTO entities (name_en, name_ar, region) OUTPUT INSERTED.id VALUES (@en, @ar, @region)');
  invalidateRefs();
  return Number(ins.recordset[0].id);
}

// A date in ISO, y/m/d, day-first d/m/y (Arabic digits too) -> 'YYYY-MM-DD', or '' when unreadable.
const isoOf = (v) => {
  const n = String(v || '').trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  const p = (x) => x.padStart(2, '0');
  let m = n.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${p(m[2])}-${p(m[3])}`;
  m = n.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
  return m ? `${m[3]}-${p(m[2])}-${p(m[1])}` : '';
};

/** No deadline on the notice: use a week after the publish date. Leaves anything the notice did say alone. */
export function fillDeadline(t) {
  if (String(t.deadline || '').trim()) return t;
  const pub = isoOf(t.publishDate);
  if (!pub) return t;
  const d = new Date(`${pub}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 7);
  t.deadline = d.toISOString().slice(0, 10);
  return t;
}

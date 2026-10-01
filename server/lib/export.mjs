// Approved tender -> TENDERGlobal "Tender Source API" payload (Field Standard v1.1).
//
// The handoff is keyed by ID: every payload carries `tender_id` (our tenders.id)
// and the LIVE ids the TenderJo site already knows — publisher_id, resource_id,
// ad_type_id, category_ids, tender_type_id. The live site acknowledges a pull with
// its own TND_ID (`live_tender_id`), which is stored and echoed back afterwards,
// so the two databases can be crossed on either id.

export const STATUS_IDS = { New: 1, Retendering: 2, Modified: 3, Extended: 4, Cancelled: 5 };

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

// Any of 2026-10-05, 2026/10/5, 5/10/2026 (regional day-first), 05-10-2026, with
// Arabic-Indic digits and a trailing time -> "2026-10-05". '' when unparseable.
export function toIsoDate(v) {
  const s = String(v ?? '').trim().replace(/[٠-٩]/g, (d) => String(AR_DIGITS.indexOf(d)));
  let y, m, d;
  let hit = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (hit) [, y, m, d] = hit;
  else if ((hit = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/))) [, d, m, y] = hit;
  else return '';
  const dt = new Date(Date.UTC(+y, +m - 1, +d));
  if (dt.getUTCFullYear() !== +y || dt.getUTCMonth() !== +m - 1 || dt.getUTCDate() !== +d) return '';
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const has = (v) => !!String(v ?? '').trim();

// What must be true before a tender can be approved (= exported). Returns the
// list of missing/invalid field keys; empty means good to go. Mirrors the PDF's
// "Required" column: both titles, publish + deadline date, publisher, ad type,
// resource, country, source link, and 1-10 categories.
export function approvalProblems(t) {
  const p = [];
  if (!has(t.tndrNameAr)) p.push('tndrNameAr');
  if (!has(t.tndrNameEn)) p.push('tndrNameEn');
  if (!toIsoDate(t.publishDate)) p.push('publishDate');
  if (!toIsoDate(t.deadline)) p.push('deadline');
  if (!has(t.entityName) && !Number(t.entityId)) p.push('entityName');
  if (!(Number(t.adTypeId) > 0)) p.push('adTypeId');
  if (!(Number(t.sourceId) > 0)) p.push('sourceId');
  if (!has(t.country)) p.push('country');
  if (!has(t.sourceUrl) && !has(t.attachment)) p.push('sourceUrl');
  const cats = Array.isArray(t.categoryIds) ? t.categoryIds.length : t.categoryId ? 1 : 0;
  if (cats < 1 || cats > 10) p.push('categoryIds');
  // Live column limits: tnd_tender_price nvarchar(50), tnd_name nvarchar(1000).
  if (String(t.tenderPrice ?? '').length > 50) p.push('tenderPrice');
  if (String(t.tndrNameAr ?? '').length > 1000 || String(t.tndrNameEn ?? '').length > 1000) p.push('title too long');
  return p;
}

// App country (JO, WW) -> live Country_Code ('jo', 'global'). Global = for everyone.
export const liveCountryCode = (c) => {
  const u = String(c || '').toUpperCase();
  return u === 'WW' || u === 'GLOBAL' ? 'global' : u.toLowerCase();
};

const abs = (u, base) => (/^https?:\/\//i.test(u) ? u : u ? `${base.replace(/\/$/, '')}${u.startsWith('/') ? '' : '/'}${u}` : '');
const fileName = (u) => decodeURIComponent((u.split('?')[0].split('#')[0].split('/').pop() || 'attachment')).slice(0, 200);

// `t` is a mapped tender row (mapTenderRow + withCategories). `baseUrl` turns our
// /data/... paths into URLs the live site can download from.
export const DEFAULT_COUNTRY_ID = 77;

// `countryIds` = optional per-country override { SA: 110, … } (env COUNTRY_IDS) of the
// numeric tnd_country; default 77.
export function toExportPayload(t, baseUrl, countryIds = {}) {
  const urls = [...new Set([t.attachment, ...(t.attachmentUrls || [])].filter(has).map((u) => abs(u, baseUrl)))].slice(0, 10);
  let image = /\.(png|jpe?g|webp|gif)$/i.test(String(t.attachment || '')) ? abs(t.attachment, baseUrl) : '';
  if (image.length > 255) image = ''; // tnd_image_path is nvarchar(255); the attachments list still carries it
  // tnd_details is ONE field: Arabic first, English after when it adds something.
  const details = [t.descriptionAr, t.descriptionEn].filter(has).filter((v, i, a) => a.indexOf(v) === i).join('\n\n');
  // Live tnd_country: every AI-imported row in the live DB carries 77 (jo, sa, ae, … and
  // global alike); the real country is the separate Country_Code column.
  const countryId = countryIds[String(t.country || '').toUpperCase()] ?? DEFAULT_COUNTRY_ID;
  return {
    tender_id: t.id,
    live_tender_id: t.liveTenderId || null,
    title_ar: t.tndrNameAr,
    title_en: t.tndrNameEn,
    tender_number: t.tenderNumber,
    publish_date: toIsoDate(t.publishDate),
    deadline_date: toIsoDate(t.deadline),
    publisher_id: t.entityLiveId || null,
    publisher_name: t.entityNameAr || t.entityName,
    publisher_name_en: t.entityNameEn || '',
    country_code: liveCountryCode(t.country),
    country_id: Number(countryId),
    ad_type_id: t.adTypeId,
    // Live AI-imported rows all have tnd_ttp_id = 0 (optional) — don't derive it from the publisher.
    tender_type_id: null,
    resource_id: t.sourceLiveId || null,
    resource_name: t.sourceNameAr || t.sourceName,
    status_id: STATUS_IDS[t.tenderStatus] || 1,
    category_ids: (t.categoryIds || []).slice(0, 10),
    source_url: t.sourceUrl || abs(t.attachment, baseUrl),
    tender_price: t.tenderPrice,
    details,
    image_url: image,
    // tat_title is nvarchar(255).
    attachments: urls.map((url) => ({ url, file_name: fileName(url), title: fileName(url).slice(0, 255) })),
    approved_at: t.approvedAt || null,
  };
}

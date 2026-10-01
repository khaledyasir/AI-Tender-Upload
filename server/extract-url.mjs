// URL tender extraction — the sibling of the image pipeline in server/index.mjs.
//
// Flow: Playwright renders the page (handles ASP.NET postbacks / SharePoint /
//   React portals) → prune boilerplate, read body text → if the page is an
//   index/list, follow each tender's detail page → Claude tool-use returns the
//   tenders in the SAME shape as image extraction, so the existing React review
//   cards + /api/tenders save path work unchanged.
//
// Needs: npm i playwright  &&  npx playwright install chromium

import { chromium } from 'playwright';
import net from 'node:net';
import crypto from 'node:crypto';
import { promises as dns } from 'node:dns';
import { logUsage } from './lib/usage.mjs';
import { promptLists } from './lib/matching.mjs';

// ── SSRF guard ────────────────────────────────────────────────────────────
// The server renders whatever URL it is handed, so refuse anything that points
// at the host itself or the private network (incl. cloud metadata 169.254.169.254).
function isBlockedIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 169 && b === 254) ||           // link-local / metadata
      (a === 172 && b >= 16 && b <= 31) ||  // private
      (a === 192 && b === 168) ||           // private
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      a >= 224                              // multicast / reserved
    );
  }
  const x = (ip || '').toLowerCase();
  return (
    x === '::' || x === '::1' ||
    x.startsWith('fe80:') || x.startsWith('fc') || x.startsWith('fd') ||
    x.startsWith('::ffff:127.') || x.startsWith('::ffff:10.') ||
    x.startsWith('::ffff:169.254.') || x.startsWith('::ffff:192.168.')
  );
}

export async function assertFetchableUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('not a valid URL'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('only http(s) URLs are allowed');
  const host = u.hostname.replace(/^\[|\]$/g, '');
  if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(host))
    throw new Error(`internal host "${host}" is not allowed`);
  let addrs;
  if (net.isIP(host)) addrs = [{ address: host }];
  else {
    try { addrs = await dns.lookup(host, { all: true }); }
    catch { throw new Error(`could not resolve host "${host}"`); }
  }
  for (const { address } of addrs) {
    if (isBlockedIp(address)) throw new Error(`host "${host}" resolves to a blocked address (${address})`);
  }
}

// One browser per process; pages are cheap, launching Chromium is not.
let browserPromise = null;
const getBrowser = () => (browserPromise ??= chromium.launch({ headless: true }));

// Tags that never carry tender content — removed before we read innerText so the
// token payload is the notice, not the portal chrome. NB: no <form> / <header>
// here — ASP.NET WebForms & SharePoint wrap the whole page in one <form>.
const STRIP_SELECTOR =
  'script,style,noscript,nav,footer,aside,iframe,svg,' +
  '[role="navigation"],[role="banner"],[role="contentinfo"],.menu,.sidebar,.breadcrumb,.ms-core-navigation';

export const DOC_RE = /\.(pdf|docx?|xlsx?|rar|zip)(\?|#|$)/i;
// Extensionless file endpoints (jafdop /home/DownloadPdf/1234) — spec docs, but
// navigating to them triggers a download, so never crawl them; treat as attachments.
export const DOC_URL_RE = /(downloadpdf|\/download\/|getfile|getattachment|\/file\/\d|\/attachment)/i;
// Links we must never open as a page.
export const NOISE_RE = /(logout|signout|login|\/print\b|mailto:|javascript:|\.(jpe?g|png|gif|svg|css|js)(\?|#|$))/i;
// Href points at ONE tender's own page (SharePoint AnnouncementsDetails.aspx?ItemId=…,
// /Bidding/123, ?id=123). Used both to spot child links to crawl and to tell
// whether the URL we were handed is itself a single tender (→ don't crawl).
export const CHILD_RE = /(details|itemid=|announcementsdetails|\/bidding\/\d|buyingtender\/index\/\d|[?&](id|idx|item|tender|no)=\d|\/\d{3,}(\/|$|\?))/i;

export const sameHost = (a, b) => { try { return new URL(a).host === new URL(b).host; } catch { return false; } };

// Turn a raw Playwright/network error into a short, specific reason a
// non-technical reviewer can act on (shown on hover over a "failed" link).
export function categorizeError(err) {
  const msg = String(err?.message || err || '');
  if (/ENOTFOUND|ERR_NAME_NOT_RESOLVED/i.test(msg)) return 'Domain not found — dead link';
  if (/ERR_CONNECTION_REFUSED|ECONNREFUSED/i.test(msg)) return 'Server refused the connection';
  if (/ERR_CONNECTION_(TIMED_OUT|CLOSED|RESET)|Timeout.*exceeded|ETIMEDOUT/i.test(msg)) return 'Page took too long to load (timeout)';
  if (/ERR_CERT|CERT_/i.test(msg)) return 'Invalid SSL certificate on that site';
  if (/blocked address|not allowed|internal host/i.test(msg)) return 'Blocked for safety (points at an internal/private address)';
  if (/download/i.test(msg)) return 'Link is a file download, not a page';
  if (/could not resolve host/i.test(msg)) return 'Domain not found — dead link';
  return msg || 'Unknown error';
}

// Bilingual "this link leads to tenders" keyword match — used only to find a
// fallback link on a site's home page when the original URL is dead.
const TENDER_LINK_RE = /(tenders?|bids?|procurement|\brfp\b|\brfq\b|notices|opportunit(y|ies)|مناقصات?|عطاءات?|منافسات?|\bطرح\b|اعلانات|إعلانات)/i;

// A given URL is dead (DNS failure, refused connection, timeout, …). Some
// portals move their tender listing without the old link redirecting — try
// the site's own home page and follow whichever link looks like it leads to
// tenders, one hop, best-effort. Returns { root, via } or null.
async function tryDomainFallback(url) {
  let origin;
  try { origin = new URL(url).origin; } catch { return null; }
  if (origin.replace(/\/$/, '') === url.replace(/\/$/, '')) return null; // the failed url WAS the homepage
  try {
    await assertFetchableUrl(origin);
    const home = await renderPage(origin, { sort: false, scroll: false });
    const candidate = home.anchors.find((a) => TENDER_LINK_RE.test(a.text) || TENDER_LINK_RE.test(a.href));
    if (!candidate) return null;
    await assertFetchableUrl(candidate.href);
    const root = await renderPage(candidate.href, { sort: true, scroll: true });
    return { root, via: candidate.href };
  } catch {
    return null;
  }
}

// A single tender's spec docs, not a whole portal's document archive — and a
// listing page's doc links can't be reliably attributed to one row among
// several. Real bug this guards against: a Libyan portal listing page handed
// every one of its 30 PDF links to each tender extracted from it. Attach the
// full list only when there's exactly one tender on the page (unambiguous);
// pair 1:1 only when the counts line up (e.g. jafdop's table); otherwise
// attach nothing rather than guess.
const MAX_DOC_LINKS_PER_TENDER = 5;
// `allowFullSet` gates the single-row case: only trust "every doc link on this
// page belongs to this one tender" when the page's own URL looks like a single
// tender's permalink (CHILD_RE) — an index/listing URL (e.g. "?start=45") that
// happened to yield just one confidently-extracted row is still a listing page
// with other, unrelated documents scattered on it.
function attributeDocLinks(rows, docLinks, allowFullSet = true) {
  if (rows.length === 1 && allowFullSet) {
    rows[0].docLinks = docLinks.slice(0, MAX_DOC_LINKS_PER_TENDER);
  } else if (rows.length > 1 && rows.length === docLinks.length) {
    rows.forEach((r, i) => { r.docLinks = [docLinks[i]]; });
  }
  return rows;
}

// Parse an ISO-ish date string to epoch ms (date part only); null if unparseable.
export const pubMs = (isoish) => {
  const t = Date.parse((isoish || '').slice(0, 10));
  return Number.isNaN(t) ? null : t;
};

// Run async `fn` over `items` with at most `n` in flight. Errors are captured
// per-item so one bad detail page never sinks the batch.
async function pool(items, n, fn) {
  const out = [];
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      try { out.push({ ok: true, value: await fn(items[idx], idx) }); }
      catch (err) { out.push({ ok: false, item: items[idx], error: err.message }); }
    }
  });
  await Promise.all(workers);
  return out;
}

// Sort a results grid newest-first: click a "published / date / تاريخ" column
// header, and a second time if the first click sorted ascending. Best-effort —
// silent no-op when there is no such header (single-tender pages, SharePoint).
async function sortByDateDesc(page) {
  try {
    // only touch things that look like a real results grid
    const gridRows = await page
      .locator('table tr, [role="row"]')
      .count()
      .catch(() => 0);
    if (gridRows < 5) return;
    const header = page
      .locator('th, [role="columnheader"], .k-link, [class*="sort"]')
      .filter({ hasText: /publish|posted|date|deadline|تاريخ|النشر|الإعلان/i })
      .first();
    if (!(await header.count())) return;
    await header.click({ timeout: 4000 });
    await page.waitForTimeout(1200);
    const dir = await header
      .getAttribute('aria-sort')
      .catch(() => null);
    if (dir !== 'descending') {
      await header.click({ timeout: 4000 });
      await page.waitForTimeout(1200);
    }
  } catch {
    /* not a sortable grid — ignore */
  }
}

// Scroll to the bottom repeatedly to trigger lazy / infinite-scroll loading.
// Stops when the page stops growing, enough rows are loaded, or the cap is hit
// (an endless grid must not scroll forever).
async function autoScroll(page, { rounds = 12, pauseMs = 800, maxRows = 300 } = {}) {
  let last = 0;
  for (let i = 0; i < rounds; i++) {
    const { h, rows } = await page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight);
      return {
        h: document.body.scrollHeight,
        rows: document.querySelectorAll('tr, li, [role="row"]').length,
      };
    });
    await page.waitForTimeout(pauseMs);
    if (h === last || rows >= maxRows) break;
    last = h;
  }
  await page.evaluate(() => window.scrollTo(0, 0));
}

/** Render one URL. Returns { text, links, anchors, docLinks, finalUrl }. Throws on nav failure. */
async function renderPage(url, { timeoutMs = 45000, sort = false, scroll = false } = {}) {
  const browser = await getBrowser();
  const context = await browser.newContext({
    locale: 'ar',
    userAgent:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36',
  });
  const page = await context.newPage();
  try {
    // 'domcontentloaded' + a fixed settle beats 'networkidle', which many gov
    // portals never reach (long-poll, analytics beacons).
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: timeoutMs });
    } catch (err) {
      if (/download/i.test(err.message)) throw new Error('link is a file download, not a page');
      throw err;
    }
    await page.waitForTimeout(2500); // let client rendering / __doPostBack finish

    if (sort) await sortByDateDesc(page);
    if (scroll) await autoScroll(page);

    const rawAnchors = await page.$$eval('a[href]', (as) =>
      as.map((a) => ({ href: a.href, text: (a.textContent || '').trim().slice(0, 120) }))
        .filter((a) => /^https?:/i.test(a.href)),
    );
    const hrefs = rawAnchors.map((a) => a.href);

    const text = await page.evaluate((sel) => {
      document.querySelectorAll(sel).forEach((el) => el.remove());
      const main =
        document.querySelector('main,[role="main"],#content,.content,article,.ms-rtestate-field') ||
        document.body;
      return (main.innerText || '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    }, STRIP_SELECTOR);

    const links = [...new Set(hrefs)];
    const seenHref = new Set();
    const anchors = rawAnchors.filter((a) => (seenHref.has(a.href) ? false : (seenHref.add(a.href), true)));
    return {
      text,
      links,
      anchors, // {href, text}[], deduped — used to find a fallback "tenders" link on a dead page's home domain
      docLinks: links.filter((h) => DOC_RE.test(h) || DOC_URL_RE.test(h)), // DOM order
      finalUrl: page.url(),
    };
  } finally {
    await context.close();
  }
}

// One tender's fields. Superset of the image pipeline: *Ar/*En/deadline keep the
// review UI working; the rest are the admin details for the ML feed.
const TENDER_ITEM = {
  type: 'object',
  properties: {
    tenderNumber: { type: 'string', description: 'Reference / tender number, e.g. "2024/15"' },
    tndrNameAr: { type: 'string', description: 'Tender title in the original Arabic' },
    tndrNameEn: { type: 'string', description: 'Clean English translation of the title' },
    countryOfOrigin: { type: 'string', description: 'ISO code of the issuing country: JO, SA, AE, QA, IQ, PS…' },
    entity: { type: 'string', description: 'Issuing government body / company EXACTLY as written on the page (official name, not shortened)' },
    entityEn: { type: 'string', description: 'English name of the issuing body (translate/transliterate if the page is Arabic-only)' },
    adTypeId: { type: 'integer', description: 'ID of the notice kind from the AD TYPES list in the system prompt (0 if no list was given)' },
    categoryIds: {
      type: 'array',
      items: { type: 'integer' },
      maxItems: 5,
      description: 'IDs from the CATEGORIES list in the system prompt — the most specific sub-categories describing what is procured. Never invent an id. [] if no list was given.',
    },
    documentFeeAmount: {
      type: ['number', 'null'],
      description: 'Cost to buy the tender documents, as a number. Convert spelled-out Arabic ("خمسة وعشرون"→25, "مائة"→100). null if free/unstated.',
    },
    documentFeeCurrency: { type: ['string', 'null'], description: 'JOD, SAR, AED, QAR, IQD… null if none' },
    bidBondPercentage: { type: ['number', 'null'], description: 'Bid bond as a percent (5 for 5%). null if a flat amount is given instead' },
    bidBond: { type: 'string', description: 'Bid bond exactly as written (flat amount or "%")' },
    publishDate: { type: ['string', 'null'], description: 'Date the tender was announced/published (تاريخ الإعلان / النشر), ISO 8601 (date only is fine). null if the page does not show it.' },
    submissionDeadline: { type: ['string', 'null'], description: 'Last date/time to submit, ISO 8601. null if absent' },
    openingDate: { type: ['string', 'null'], description: 'Envelope opening date, ISO 8601. null if absent' },
    noticeType: { type: 'string', description: 'Arabic procurement type: عطاء، مناقصة، استدراج عروض اسعار…' },
    descriptionAr: { type: 'string', description: 'One-line scope in Arabic (≤180 chars)' },
    descriptionEn: { type: 'string', description: 'One-line scope in English (≤180 chars)' },
    submissionLocation: { type: 'string' },
    qualifications: { type: 'string', description: 'Required classifications / prequal (≤180 chars)' },
    confidence: { type: 'integer', description: '0-100 confidence in this row' },
  },
  required: ['tndrNameAr', 'tndrNameEn', 'countryOfOrigin', 'confidence'],
};

const TENDERS_TOOL = {
  name: 'record_tenders',
  description: 'Record every distinct tender notice found in the text.',
  input_schema: {
    type: 'object',
    properties: { tenders: { type: 'array', items: TENDER_ITEM } },
    required: ['tenders'],
  },
};

const SYSTEM_PROMPT = `You extract tender notices from the scraped text of a Levant/Gulf procurement portal and call record_tenders with one array entry per distinct tender.

Regional variation you MUST handle:
- Countries: Jordan (JOD), Saudi Arabia / Etimad (SAR), UAE (AED), Qatar (QAR), Iraq (IQD), Palestine, Kuwait, Oman, Bahrain. Infer countryOfOrigin from the text, the entity, currency words, or the domain in the URL.
- Terminology differs by region for the same concept — treat as synonyms:
  · Tender: عطاء / مناقصة / منافسة (GCC) / كراسة الشروط / دعوة عطاء
  · Bid bond: كفالة دخول العطاء / التأمين الابتدائي / ضمان دخول العطاء / الضمان الابتدائي
  · Document fee: ثمن نسخة العطاء / قيمة وثائق العطاء / رسم شراء الكراسة / ثمن المستندات
  · Deadline: آخر موعد لتقديم العروض / تاريخ الإقفال / موعد الإيداع / آخر موعد للبيع
  · Opening: موعد فتح المظاريف / جلسة فتح العروض / فض العطاءات
- Numbers may be spelled out in Arabic — convert to digits (خمسة وعشرون = 25، مائة = 100، ألفان = 2000). Arabic-Indic digits (٠١٢…) → Western.
- Dates may be Hijri (هـ) or Gregorian (م), often dd/mm/yyyy. Prefer Gregorian; output ISO 8601. Convert if only Hijri is given.
- publishDate is important: look hard for the announcement/publication date — a "تاريخ الإعلان / تاريخ النشر / نشر بتاريخ / تاريخ الطرح" label, a date column in a listing table, or the newspaper/page issue date (which then applies to every tender on that page). Only use null if there is truly no date anywhere on the page. Do NOT put today's date as a guess.
- entity: copy the issuing organisation's official name exactly as the page writes it (never abbreviate or summarise) — it is matched against a registry of ~8,000 publishers by name, so exact wording matters.
- If a field is genuinely absent, use null / "" — never guess.
- A page listing many tenders with only titles + numbers: still return one entry each, leaving unknown fields null.
- Always fill BOTH languages: tndrNameAr + descriptionAr must never be empty. If the portal is English-only, translate the English into professional Modern Standard Arabic. Likewise fill tndrNameEn / descriptionEn from Arabic. This dashboard is bilingual.`;

async function llmExtract(anthropic, model, { text, finalUrl, docLinks }, refs) {
  if (!text || text.length < 40) return [];
  const resp = await anthropic.messages.create({
    model,
    max_tokens: 4096,
    // The ID lists are big and identical for every page of a crawl — cache them.
    system: [{ type: 'text', text: SYSTEM_PROMPT + (refs ? promptLists(refs) : ''), cache_control: { type: 'ephemeral' } }],
    tools: [TENDERS_TOOL],
    tool_choice: { type: 'tool', name: 'record_tenders' },
    messages: [
      {
        role: 'user',
        content:
          `Source URL: ${finalUrl}\n` +
          `Document links on the page: ${docLinks.join(', ') || 'none'}\n\n` +
          `--- PAGE TEXT ---\n${text.slice(0, 60000)}`,
      },
    ],
  });
  logUsage('url_extract', model, resp.usage); // fire-and-forget — never block extraction on a logging write
  const call = resp.content.find((c) => c.type === 'tool_use');
  return call?.input?.tenders ?? [];
}

// Map an extracted dict onto the shape the React review cards + /api/tenders
// already expect, carrying the extra admin fields alongside.
export function toTender(d, { sourceUrl, docLinks, fallbackCountry }) {
  return {
    tenderNumber: d.tenderNumber || '',
    tndrNameEn: d.tndrNameEn || '',
    tndrNameAr: d.tndrNameAr || '',
    // Keep the real extracted date (or empty) — do NOT default to today here, the
    // sinceDate filter needs to tell "undated" apart from "published now".
    publishDate: (d.publishDate || '').slice(0, 10),
    deadline: d.submissionDeadline || '',
    openingDate: d.openingDate || '',
    tenderPrice:
      d.documentFeeAmount != null
        ? `${d.documentFeeAmount}${d.documentFeeCurrency ? ' ' + d.documentFeeCurrency : ''}`
        : '',
    documentFeeAmount: d.documentFeeAmount ?? null,
    documentFeeCurrency: d.documentFeeCurrency ?? null,
    bidBond: d.bidBond || (d.bidBondPercentage != null ? `${d.bidBondPercentage}%` : ''),
    bidBondPercentage: d.bidBondPercentage ?? null,
    tenderStatus: 'New',
    noticeType: d.noticeType || 'عطاء',
    adTypeId: Number(d.adTypeId) || 0,
    categoryIds: Array.isArray(d.categoryIds) ? d.categoryIds : [],
    entity: d.entity || '',
    entityEn: d.entityEn || '',
    entityName: d.entity || d.entityEn || '',
    country: (d.countryOfOrigin || fallbackCountry || 'JO').toUpperCase(),
    descriptionEn: d.descriptionEn || '',
    descriptionAr: d.descriptionAr || '',
    submissionLocation: d.submissionLocation || '',
    qualifications: d.qualifications || '',
    confidence: Number(d.confidence) || 0,
    sourceUrl,
    attachmentUrls: docLinks,
    attachment: docLinks[0] || '',
  };
}

// Key on the title first (so a thin wizard/detail page collapses into its rich
// index row even when it has no tender number), number as the fallback.
export const norm = (s) => (s || '').replace(/\s+/g, ' ').replace(/[()[\]{}،,.:؛;_-]/g, '').trim().toLowerCase();
export const dedupeKey = (d) =>
  norm(d.tndrNameAr).slice(0, 70) ||
  norm(d.tndrNameEn).slice(0, 70) ||
  (d.tenderNumber || '').trim().toLowerCase();

/**
 * Extract every tender reachable from `url`.
 * `anthropic` is the shared SDK client from server/index.mjs.
 * Returns { tenders: [...], errors: [...] } — same contract as /api/extract-tenders.
 */
export async function extractTenderFromUrl(
  url,
  anthropic,
  model = process.env.CLAUDE_MODEL || 'claude-sonnet-5',
  { maxDetailPages = 25, fallbackCountry, sinceDate, priorHash, onRootHash, isFallback = false, refs } = {},
) {
  // A "dead" link is often NOT a network failure — most portals serve a normal
  // 200 for a moved/retired page (soft-404, generic homepage), which loads
  // fine but yields zero tenders. So the domain fallback below is tried both
  // on an outright load failure AND, later, when the page loaded but nothing
  // was found on it — one retry, never a fallback of a fallback.
  const runFallback = async (why) => {
    if (isFallback) return null;
    const fb = await tryDomainFallback(url);
    if (!fb) return null;
    const result = await extractTenderFromUrl(fb.via, anthropic, model, {
      maxDetailPages, fallbackCountry, sinceDate, isFallback: true, refs,
    });
    const fbNote = `${why} — followed the site's own tenders link instead: ${fb.via}`;
    return { ...result, note: result.note ? `${fbNote} · ${result.note}` : fbNote, fallbackVia: fb.via };
  };

  const errors = [];
  let root;
  try {
    await assertFetchableUrl(url);
    // The landing page may be a lazy-loading, non-date-sorted results grid
    // (e.g. ungm.org/Public/Notice) — sort newest-first and scroll to load rows.
    root = await renderPage(url, { sort: true, scroll: true });
  } catch (err) {
    const fb = await runFallback('Original link was dead');
    if (fb) return fb;
    return { tenders: [], errors: [{ url, error: categorizeError(err) }] };
  }

  // Content fingerprint of the rendered listing text. A scheduled re-scrape
  // passes the last run's hash as `priorHash`; if the page reads the same we
  // return here WITHOUT calling Claude — this is what keeps a 1000-link nightly
  // sweep cheap when most portals published nothing.
  const rootHash = crypto.createHash('sha256').update(root.text || '').digest('hex');
  if (typeof onRootHash === 'function') onRootHash(rootHash);
  if (priorHash && priorHash === rootHash) {
    return { tenders: [], errors: [], unchanged: true, message: 'Page text unchanged since last visit — skipped.' };
  }

  // Always parse the page we were handed. docLinks starts empty — final
  // attribution happens once every page in this crawl has been rendered (see
  // the recurrence pass below `isIndex`), not here.
  const rootRows = (await llmExtract(anthropic, model, root, refs)).map((d) => ({ d, sourceUrl: root.finalUrl, docLinks: [] }));
  const pages = [
    { finalUrl: root.finalUrl, docLinks: root.docLinks, rows: rootRows, allowFullSet: CHILD_RE.test(url) },
  ];

  // Incremental guard. Compares the tender's *publish* date only (a future
  // deadline says nothing about when it was announced).
  const cutoff = sinceDate ? Date.parse(sinceDate) : NaN;
  if (!Number.isNaN(cutoff) && rootRows.length) {
    const stamps = rootRows.map((r) => pubMs(r.d.publishDate)).filter((t) => t != null);
    // Only skip the crawl when the page HAS publish dates and they're all old.
    if (stamps.length === rootRows.length && Math.max(...stamps) < cutoff) {
      return {
        tenders: [],
        errors: [],
        skipped: true,
        message: `Newest tender on the page was published ${new Date(Math.max(...stamps)).toISOString().slice(0, 10)}, before ${sinceDate} — nothing new.`,
      };
    }
  }

  // Child detail pages linked from here (skip files, noise, self, the doc links).
  const detailLinks = root.links
    .filter((h) => sameHost(h, root.finalUrl) && CHILD_RE.test(h))
    .filter((h) => !DOC_RE.test(h) && !DOC_URL_RE.test(h) && !NOISE_RE.test(h))
    .filter((h) => h.split('#')[0] !== root.finalUrl.split('#')[0])
    .slice(0, maxDetailPages);

  // ponytail: crawl heuristic — an index page is one whose OWN url isn't a single
  // tender (no ItemId/id=…) yet links to 3+ that are. One level deep, hard-capped,
  // no pagination follow.
  // Skip the crawl when the listing grid ALREADY gave rich rows (number + a date
  // for most of them) — big grids like ungm.org would otherwise crawl dozens of
  // detail pages for data we already have.
  const rootRich =
    rootRows.length >= 8 &&
    rootRows.filter(
      (r) => (r.d.tenderNumber || '').trim() && (r.d.submissionDeadline || r.d.publishDate),
    ).length >= rootRows.length * 0.8;
  const isIndex = !CHILD_RE.test(url) && detailLinks.length >= 3 && !rootRich;

  if (isIndex) {
    const results = await pool(detailLinks, 3, async (link) => {
      await assertFetchableUrl(link);
      const page = await renderPage(link);
      const found = await llmExtract(anthropic, model, page, refs);
      return {
        finalUrl: page.finalUrl,
        docLinks: page.docLinks,
        rows: found.map((d) => ({ d, sourceUrl: page.finalUrl, docLinks: [] })),
        allowFullSet: true, // detail links were already filtered through CHILD_RE
      };
    });
    for (const r of results) {
      if (r.ok) pages.push(r.value);
      else errors.push({ url: r.item, error: r.error });
    }
  }

  // A document link that shows up on 2+ distinct pages within this one crawl
  // is a persistent widget (sidebar "circulars" archive, footer "forms" list),
  // not something specific to any one tender — real example: a Libyan ports
  // authority site with no isolable main-content region, where every tender
  // page carried the same ~59-link circulars sidebar, each one independently
  // "confidently" attached (single tender, own detail page) before this check
  // existed. Strip anything recurring before attribution runs at all.
  const seenOnPages = new Map();
  for (const { docLinks } of pages) {
    for (const u of new Set(docLinks)) seenOnPages.set(u, (seenOnPages.get(u) || 0) + 1);
  }
  const siteWide = new Set([...seenOnPages].filter(([, n]) => n >= 2).map(([u]) => u));

  const raw = [];
  for (const { docLinks, rows, allowFullSet } of pages) {
    attributeDocLinks(rows, docLinks.filter((u) => !siteWide.has(u)), allowFullSet);
    raw.push(...rows);
  }

  // Merge-dedupe by tender number / title: a later, more complete hit fills the
  // blanks of an earlier thin one; confidence takes the max.
  const byKey = new Map();
  for (const { d, sourceUrl, docLinks } of raw) {
    const key = dedupeKey(d);
    if (!key) continue;
    const row = toTender(d, { sourceUrl, docLinks, fallbackCountry });
    const prev = byKey.get(key);
    if (!prev) { byKey.set(key, row); continue; }
    for (const [k, v] of Object.entries(row)) {
      if ((prev[k] === '' || prev[k] == null || (Array.isArray(prev[k]) && !prev[k].length)) && v) prev[k] = v;
    }
    prev.confidence = Math.max(prev.confidence, row.confidence);
  }
  let tenders = [...byKey.values()];
  let note;

  // Apply the cutoff on publish date. A tender with no visible publish date can't
  // be shown to be new, so it's held back too — but we say how many.
  if (!Number.isNaN(cutoff)) {
    const kept = [];
    let older = 0;
    let undated = 0;
    for (const t of tenders) {
      const ms = pubMs(t.publishDate);
      if (ms == null) undated++;
      else if (ms < cutoff) older++;
      else kept.push(t);
    }
    tenders = kept;
    if (!kept.length && !errors.length) {
      return {
        tenders: [],
        errors: [],
        skipped: true,
        message:
          `Nothing published on or after ${sinceDate}` +
          (older || undated ? ` — ${older} older, ${undated} with no visible date on the page.` : '.'),
      };
    }
    if (older || undated) {
      note = `${kept.length} new · skipped ${older} older + ${undated} undated (relative to ${sinceDate}).`;
    }
  }

  if (!tenders.length && !errors.length) {
    const fb = await runFallback('Original link loaded but had no tenders on it');
    if (fb) return fb;
    errors.push({ url, error: 'Page loaded but no tender could be extracted (login wall or unusual layout?).' });
  }
  return { tenders, errors, note };
}

// Runnable self-check: node server/extract-url.mjs <url>
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const target = process.argv[2];
  if (!target) { console.error('usage: node server/extract-url.mjs <tender-url>'); process.exit(1); }
  const Anthropic = (await import('@anthropic-ai/sdk')).default;
  await import('dotenv/config');
  const client = new Anthropic({ apiKey: process.env.CLAUDE_API_KEY });
  const out = await extractTenderFromUrl(target, client);
  console.log(JSON.stringify(out, null, 2));
  console.log(`\n→ ${out.tenders.length} tender(s), ${out.errors.length} error(s)`);
  console.assert(out.tenders.length || out.errors.length, 'expected tenders or errors, got neither');
  process.exit(0);
}

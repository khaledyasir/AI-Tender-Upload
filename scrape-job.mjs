// Scheduled tender scraper — walks every ACTIVE watchlist, re-visits each portal
// URL, and drops genuinely new tenders into Review. Meant to run twice a day
// from Windows Task Scheduler (see README); also runnable by hand for testing:
//
//   node scrape-job.mjs --country LY            # only Libya watchlists
//   node scrape-job.mjs --watchlist 3           # one list by id (or name)
//   node scrape-job.mjs --country LY --dry-run  # render + hash, write nothing
//   node scrape-job.mjs --limit 20              # first 20 links per list
//   node scrape-job.mjs --force                 # ignore the "run in progress" guard
//
// Cost control: each URL's rendered listing text is hashed. If the hash matches
// last visit, the page is skipped WITHOUT a Claude call (see extract-url.mjs).
// So the first run pays full price; later runs only pay for pages that changed.
//
// ponytail: no batch transaction — a mid-run crash leaves the rows already
// inserted plus un-hashed URLs that simply get re-done next run. Add a
// per-watchlist transaction only if partial runs turn out to matter.

import 'dotenv/config';
import crypto from 'node:crypto';
import sql from 'mssql/msnodesqlv8.js';
import Anthropic from '@anthropic-ai/sdk';
import { extractTenderFromUrl, assertFetchableUrl, DOC_RE, DOC_URL_RE } from './extract-url.mjs';
import { getPool } from './lib/db.mjs';
import {
  resolveEntityId,
  findDuplicateTender,
  getTenderById,
  diffTender,
  insertTender,
  updateTender,
  sourceBlockFor,
  DOCX_TYPE,
} from './lib/extraction.mjs';

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d = '') => {
  const i = args.indexOf(`--${n}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d;
};

const DRY = flag('dry-run');
const FORCE = flag('force'); // ignore the "another run is in progress" guard
const ONLY_COUNTRY = opt('country').toUpperCase();
const ONLY_WATCHLIST = opt('watchlist');
const PER_LIST_LIMIT = parseInt(opt('limit'), 10) || 0; // 0 = all
const CONCURRENCY = Math.max(1, Math.min(8, parseInt(process.env.SCRAPE_CONCURRENCY || '4', 10)));

// PDF enrichment: when the listing omits a required field, open the linked spec
// document and let Claude fill just that field. OFF by default — turn on with
// SCRAPE_FETCH_PDFS=1 once TenderJo's servers can reach the portals' file hosts.
const FETCH_PDFS = process.env.SCRAPE_FETCH_PDFS === '1';
const PDF_MAX_BYTES = 12 * 1024 * 1024;
const PDF_FILL_FIELDS = ['deadline', 'tenderPrice', 'bidBond'];

const urlHash = (u) => crypto.createHash('sha256').update(u).digest('hex');
const isRealDate = (d) => d && new Date(d).getFullYear() > 1901;
const sinceOf = (d) => (isRealDate(d) ? new Date(d).toISOString().slice(0, 10) : '');

async function main() {
  if (!process.env.CLAUDE_API_KEY) {
    console.error('CLAUDE_API_KEY is not set — copy .env.example to .env first.');
    process.exit(1);
  }
  const anthropic = new Anthropic({ apiKey: process.env.CLAUDE_API_KEY });
  const model = process.env.CLAUDE_MODEL || 'claude-sonnet-5';
  const pool = await getPool(); // env-driven; creates DB/schema/seed on a fresh box

  // Reap crashed runs — anything still "open" after 6h is dead; close it so it
  // stops blocking new runs and stops showing as "running" in the UI forever.
  await pool.request().query(`
    UPDATE scrape_runs
    SET finished_at = GETDATE(),
        errors = '[{"url":"","error":"run did not finish (reaped after 6h)"}]'
    WHERE finished_at < '1901-01-01' AND started_at <= DATEADD(hour, -6, GETDATE())`);

  // Overlap guard — only one scrape at a time on this machine. Two Task
  // Scheduler entries (17:00 / 22:00) can't collide unless a run runs long.
  if (!FORCE) {
    const open = await pool.request().query(`
      SELECT TOP 1 id, started_at FROM scrape_runs
      WHERE finished_at < '1901-01-01' ORDER BY id DESC`);
    if (open.recordset.length) {
      console.log(
        `Run #${open.recordset[0].id} (started ${new Date(open.recordset[0].started_at).toISOString()}) ` +
        `is still in progress — exiting. Use --force to override.`,
      );
      await pool.close();
      return;
    }
  }

  let lists = (
    await pool.request().query('SELECT * FROM watchlists WHERE active = 1 ORDER BY id')
  ).recordset;
  if (ONLY_COUNTRY) lists = lists.filter((w) => (w.country_code || '').toUpperCase() === ONLY_COUNTRY);
  if (ONLY_WATCHLIST)
    lists = lists.filter((w) => String(w.id) === ONLY_WATCHLIST || w.name === ONLY_WATCHLIST);

  if (!lists.length) {
    console.log('No matching active watchlists.');
    await pool.close();
    return;
  }

  for (const w of lists) await runWatchlist(pool, anthropic, model, w);
  await pool.close();
  console.log('\nDone.');
}

async function runWatchlist(pool, anthropic, model, w) {
  let urls = [];
  try { urls = JSON.parse(w.urls || '[]'); } catch { urls = []; }
  if (PER_LIST_LIMIT) urls = urls.slice(0, PER_LIST_LIMIT);
  const since = sinceOf(w.last_run_at);
  console.log(
    `\n▶ ${w.name} (${w.country_code}) — ${urls.length} link(s)` +
    `${since ? `, since ${since}` : ''}${DRY ? ' [dry-run]' : ''}`,
  );
  if (!urls.length) return;

  let runId = 0;
  if (!DRY) {
    const r = await pool
      .request()
      .input('wid', sql.Int, w.id)
      .input('wn', sql.NVarChar(200), w.name || '')
      .input('cc', sql.NVarChar(10), (w.country_code || '').toUpperCase())
      .input('lt', sql.Int, urls.length)
      .query(
        `INSERT INTO scrape_runs (watchlist_id, watchlist_name, country_code, links_total)
         OUTPUT INSERTED.id VALUES (@wid, @wn, @cc, @lt)`,
      );
    runId = Number(r.recordset[0].id);
  }

  const counts = { newC: 0, updC: 0, skipC: 0, failC: 0 };
  const errs = [];
  let i = 0;
  const worker = async () => {
    while (i < urls.length) {
      const url = urls[i++];
      try {
        const r = await scrapeOne(pool, anthropic, model, url, w, since);
        counts.newC += r.newC;
        counts.updC += r.updC;
        if (r.unchanged) counts.skipC++;
      } catch (err) {
        counts.failC++;
        const msg = err?.message || String(err);
        errs.push({ url, error: msg });
        console.warn(`   ✗ ${url} — ${msg}`);
        if (!DRY) await bumpFail(pool, url).catch(() => {});
      }
      if (!DRY && runId)
        await pool.request().input('id', sql.Int, runId)
          .query('UPDATE scrape_runs SET links_done = links_done + 1 WHERE id = @id')
          .catch(() => {});
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, urls.length) }, worker));

  console.log(
    `   ${counts.newC} new · ${counts.updC} updated · ${counts.skipC} unchanged · ${counts.failC} failed`,
  );

  if (!DRY) {
    await pool
      .request()
      .input('id', sql.Int, runId)
      .input('n', sql.Int, counts.newC)
      .input('u', sql.Int, counts.updC)
      .input('s', sql.Int, counts.skipC)
      .input('f', sql.Int, counts.failC)
      .input('e', sql.NVarChar(sql.MAX), JSON.stringify(errs.slice(0, 100)))
      .query(
        `UPDATE scrape_runs SET finished_at = GETDATE(),
           new_count = @n, updated_count = @u, skipped_count = @s, failed_count = @f, errors = @e
         WHERE id = @id`,
      );
    await pool.request().input('id', sql.Int, w.id)
      .query('UPDATE watchlists SET last_run_at = GETDATE() WHERE id = @id');
  }
}

async function scrapeOne(pool, anthropic, model, url, w, since) {
  const h = urlHash(url);
  const prior = await pool
    .request()
    .input('h', sql.NVarChar(64), h)
    .query('SELECT content_hash FROM scrape_url_state WHERE url_hash = @h');
  const priorHash = prior.recordset[0]?.content_hash || '';

  let rootHash = '';
  const out = await extractTenderFromUrl(url, anthropic, model, {
    fallbackCountry: (w.country_code || '').toUpperCase() || undefined,
    sinceDate: since || undefined,
    priorHash,
    onRootHash: (hh) => { rootHash = hh; },
  });

  // Unchanged page — no Claude call happened. Refresh the fingerprint's
  // timestamp and move on.
  if (out.unchanged) {
    if (!DRY && rootHash) await saveUrlState(pool, h, url, rootHash, 'unchanged');
    return { unchanged: true, newC: 0, updC: 0 };
  }
  // A load/parse failure with nothing to show for it → count as failed.
  if (out.errors?.length && !out.tenders.length) {
    throw new Error(out.errors[0].error);
  }

  let newC = 0;
  let updC = 0;
  for (const t of out.tenders) {
    t.country = t.country || (w.country_code || '').toUpperCase() || 'JO';
    if (FETCH_PDFS) await enrichFromPdf(t, anthropic, model);
    if (DRY) { newC++; continue; }
    if (!t.entityId && t.entityName?.trim()) {
      t.entityId = await resolveEntityId(pool, t.entityName, t.country);
    }

    const dupId = await findDuplicateTender(pool, t);
    if (dupId) {
      // Known tender — update in place only if a re-review-worthy field moved
      // (deadline / price / notice type / cancellation), and send it back to
      // Review so a human re-checks. Human-set fields (category, entity) survive
      // because the merge starts from the stored row.
      const existing = await getTenderById(pool, dupId);
      const d = existing ? diffTender(existing, t) : { changed: false };
      if (d.changed) {
        const merged = { ...existing };
        for (const f of d.fields) merged[f] = t[f];
        merged.tenderStatus = d.status;
        merged.reviewState = 'Review';
        await updateTender(pool, dupId, merged);
        updC++;
      }
      continue;
    }

    await insertTender(pool, t);
    newC++;
  }

  // Save the fingerprint only AFTER the inserts succeed, so a failed save is
  // retried (not silently skipped) next run.
  if (!DRY && rootHash) await saveUrlState(pool, h, url, rootHash, 'ok');
  return { unchanged: false, newC, updC };
}

// Download the tender's linked spec document and let Claude read the fields the
// listing page left blank. Best-effort: any failure leaves the tender untouched.
// Gated by SCRAPE_FETCH_PDFS (see top of file).
async function enrichFromPdf(t, anthropic, model) {
  const link = (t.attachmentUrls || []).find((u) => DOC_RE.test(u) || DOC_URL_RE.test(u)) || t.attachment || '';
  if (!link || !/^https?:\/\//i.test(link)) return;
  const missing = PDF_FILL_FIELDS.filter((f) => !(t[f] || '').toString().trim());
  if (!missing.length) return;
  try {
    await assertFetchableUrl(link);
    const resp = await fetch(link, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
    if (!resp.ok) return;
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > PDF_MAX_BYTES || buf.length < 100) return;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    const mediaType =
      ct.includes('pdf') || /\.pdf(\?|#|$)/i.test(link) ? 'application/pdf' :
      ct.includes('word') || /\.docx?(\?|#|$)/i.test(link) ? DOCX_TYPE : '';
    if (!mediaType) return;
    const block = await sourceBlockFor(mediaType, buf);
    const r = await anthropic.messages.create({
      model,
      max_tokens: 700,
      system:
        'You read ONE government tender document and reply with ONLY a compact JSON object. ' +
        'Allowed keys: "deadline" (ISO 8601), "tenderPrice" (e.g. "25 JOD"), "bidBond" (amount or "%"). ' +
        'Include a key only if the document clearly states it. No prose, no markdown.',
      messages: [
        { role: 'user', content: [block, { type: 'text', text: `Fill only these missing fields if present: ${missing.join(', ')}.` }] },
      ],
    });
    const txt = r.content.find((c) => c.type === 'text')?.text || '';
    const obj = JSON.parse((txt.match(/\{[\s\S]*\}/) || ['{}'])[0]);
    for (const f of missing) {
      if (obj[f] && String(obj[f]).trim()) t[f] = String(obj[f]).trim();
    }
  } catch {
    /* leave the tender as extracted */
  }
}

async function saveUrlState(pool, h, url, contentHash, status) {
  await pool
    .request()
    .input('h', sql.NVarChar(64), h)
    .input('u', sql.NVarChar(1000), url)
    .input('c', sql.NVarChar(64), contentHash)
    .input('s', sql.NVarChar(20), status)
    .query(`
      MERGE scrape_url_state AS tgt
      USING (SELECT @h AS url_hash) AS src ON tgt.url_hash = src.url_hash
      WHEN MATCHED THEN UPDATE SET content_hash = @c, last_seen_at = GETDATE(), last_status = @s, fail_count = 0
      WHEN NOT MATCHED THEN INSERT (url_hash, url, content_hash, last_status) VALUES (@h, @u, @c, @s);`);
}

async function bumpFail(pool, url) {
  const h = urlHash(url);
  await pool
    .request()
    .input('h', sql.NVarChar(64), h)
    .input('u', sql.NVarChar(1000), url)
    .query(`
      MERGE scrape_url_state AS tgt
      USING (SELECT @h AS url_hash) AS src ON tgt.url_hash = src.url_hash
      WHEN MATCHED THEN UPDATE SET last_seen_at = GETDATE(), last_status = 'failed', fail_count = fail_count + 1
      WHEN NOT MATCHED THEN INSERT (url_hash, url, last_status, fail_count) VALUES (@h, @u, 'failed', 1);`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

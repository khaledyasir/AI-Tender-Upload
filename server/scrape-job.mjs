// Scheduled tender scraper, walks every ACTIVE watchlist, re-visits each portal
// URL, and drops genuinely new tenders into Review. Meant to run twice a day
// from Windows Task Scheduler (see README); also runnable by hand for testing:
//
//   node server/scrape-job.mjs --country LY            # only Libya watchlists
//   node server/scrape-job.mjs --watchlist 3           # one list by id (or name)
//   node server/scrape-job.mjs --country LY --dry-run  # render + hash, write nothing
//   node server/scrape-job.mjs --limit 20              # first 20 links per list
//   node server/scrape-job.mjs --force                 # ignore the "run in progress" guard
//
// Cost control: each URL's rendered listing text is hashed. If the hash matches
// last visit, the page is skipped WITHOUT a Claude call (see extract-url.mjs).
// So the first run pays full price; later runs only pay for pages that changed.
//
// ponytail: no batch transaction, a mid-run crash leaves the rows already
// inserted plus un-hashed URLs that simply get re-done next run. Add a
// per-watchlist transaction only if partial runs turn out to matter.

import 'dotenv/config';
import sql from 'mssql/msnodesqlv8.js';
import Anthropic from '@anthropic-ai/sdk';
import { extractTenderFromUrl, assertFetchableUrl } from './extract-url.mjs';
import { getPool } from './lib/db.mjs';
import { getPriorHash, saveUrlState, bumpFail } from './lib/url-state.mjs';
import { processTenderFiles } from './lib/attachments.mjs';
import { loadRefs, applyRefs } from './lib/matching.mjs';
import { openRunLog, purgeOldLogs } from './lib/run-log.mjs';
import {
  resolveEntityId,
  findDuplicateTender,
  getTenderById,
  diffTender,
  insertTender,
  updateTender,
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

// PDF enrichment (lib/pdf-enrich.mjs): whenever a tender is missing a field (number,
// dates, fee, bid bond, location, qualifications) its linked PDF/Word file is read by
// Claude to fill it in. ON by default; SCRAPE_FETCH_PDFS=0 turns it off to save cost.
const FETCH_PDFS = process.env.SCRAPE_FETCH_PDFS !== '0';

// One log file per job run (logs/scrape-<timestamp>.log), purged after a week.
const jobLog = openRunLog('scrape');
const say = (msg) => { console.log(msg); jobLog('INFO', msg.trim()); };

const isRealDate = (d) => d && new Date(d).getFullYear() > 1901;
const sinceOf = (d) => (isRealDate(d) ? new Date(d).toISOString().slice(0, 10) : '');

async function main() {
  purgeOldLogs();
  jobLog('START', `args: ${args.join(' ') || '(none)'} · concurrency ${CONCURRENCY} · log ${jobLog.fileName}`);
  if (!process.env.CLAUDE_API_KEY) {
    console.error('CLAUDE_API_KEY is not set, copy .env.example to .env first.');
    process.exit(1);
  }
  const anthropic = new Anthropic({ apiKey: process.env.CLAUDE_API_KEY });
  const model = process.env.CLAUDE_MODEL || 'claude-sonnet-5';
  const pool = await getPool(); // env-driven; creates DB/schema/seed on a fresh box

  // Reap crashed runs, anything still "open" after 6h is dead; close it so it
  // stops blocking new runs and stops showing as "running" in the UI forever.
  await pool.request().query(`
    UPDATE scrape_runs
    SET finished_at = GETDATE(),
        errors = '[{"url":"","error":"run did not finish (reaped after 6h)"}]'
    WHERE finished_at < '1901-01-01' AND started_at <= DATEADD(hour, -6, GETDATE())`);

  // Overlap guard, only one scrape at a time on this machine. Two Task
  // Scheduler entries (17:00 / 22:00) can't collide unless a run runs long.
  if (!FORCE) {
    const open = await pool.request().query(`
      SELECT TOP 1 id, started_at FROM scrape_runs
      WHERE finished_at < '1901-01-01' ORDER BY id DESC`);
    if (open.recordset.length) {
      console.log(
        `Run #${open.recordset[0].id} (started ${new Date(open.recordset[0].started_at).toISOString()}) ` +
        `is still in progress, exiting. Use --force to override.`,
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
  say('\nDone.');
  jobLog('END', 'run finished');
}

async function runWatchlist(pool, anthropic, model, w) {
  let urls = [];
  try { urls = JSON.parse(w.urls || '[]'); } catch { urls = []; }
  if (PER_LIST_LIMIT) urls = urls.slice(0, PER_LIST_LIMIT);
  const since = sinceOf(w.last_run_at);
  say(
    `\n▶ ${w.name} (${w.country_code}), ${urls.length} link(s)` +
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
        console.warn(`   ✗ ${url}, ${msg}`);
        jobLog('FAIL', `${url}, ${msg}`);
        if (!DRY) await bumpFail(pool, url).catch(() => {});
      }
      if (!DRY && runId)
        await pool.request().input('id', sql.Int, runId)
          .query('UPDATE scrape_runs SET links_done = links_done + 1 WHERE id = @id')
          .catch(() => {});
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, urls.length) }, worker));

  say(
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
  const priorHash = await getPriorHash(pool, url);
  const refs = await loadRefs(pool);

  let rootHash = '';
  const out = await extractTenderFromUrl(url, anthropic, model, {
    fallbackCountry: (w.country_code || '').toUpperCase() || undefined,
    sinceDate: since || undefined,
    refs,
    priorHash,
    onRootHash: (hh) => { rootHash = hh; },
    log: jobLog,
    // undated tenders get their PDF read BEFORE the date filter (see extract-url.mjs)
    enrichTender: (t) => processTenderFiles(t, { country: t.country || (w.country_code || '').toUpperCase(), anthropic, model, enrich: FETCH_PDFS, log: jobLog }),
  });

  // Unchanged page, no Claude call happened. Refresh the fingerprint's
  // timestamp and move on.
  if (out.unchanged) {
    if (!DRY && rootHash) await saveUrlState(pool, url, rootHash, 'unchanged');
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
    applyRefs(refs, t); // publisher / ad type / categories -> live ids
    t.runLog = jobLog.fileName; // lets a flagged tender point at the log of the run that pulled it
    t.runDates = since ? `${since} →` : '';
    if (DRY) { newC++; continue; }
    if (!t.entityId) t.entityName = ''; // an unmatched publisher stays empty, we never invent one

    const dupId = await findDuplicateTender(pool, t);
    if (dupId) {
      // Known tender, update in place only if a re-review-worthy field moved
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

    // Only tenders we are really inserting get their files copied to the server.
    await processTenderFiles(t, { country: t.country, anthropic, model, enrich: FETCH_PDFS, log: jobLog });
    await insertTender(pool, t);
    newC++;
  }

  // Save the fingerprint only AFTER the inserts succeed, so a failed save is
  // retried (not silently skipped) next run.
  // Hash only a page that produced tenders or was proven to hold nothing new -
  // an empty/failed read must be retried next run, not remembered as "unchanged".
  if (!DRY && rootHash && (out.tenders.length || out.skipped)) await saveUrlState(pool, url, rootHash, 'ok');
  jobLog('DONE', `${url} → ${newC} new, ${updC} updated of ${out.tenders.length} found${out.skipped ? ` (${out.message})` : ''}`);
  return { unchanged: false, newC, updC };
}


main().catch((err) => {
  console.error(err);
  process.exit(1);
});

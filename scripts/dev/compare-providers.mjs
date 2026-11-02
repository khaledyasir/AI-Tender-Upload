import 'dotenv/config';
import fs from 'fs';
import path from 'path';
import Anthropic from '@anthropic-ai/sdk';
import { getPool } from '../../server/lib/db.mjs';
import { loadRefs } from '../../server/lib/matching.mjs';
import { renderPage, llmExtract, dedupeKey } from '../../server/extract-url.mjs';
import { socialPlatform } from '../../server/lib/social.mjs';

/*
 * Dev helper: does DeepSeek read page text as well as Claude? Takes the websites the tenders already in the DB came
 * from (or --urls file.txt, one per line), loads each page ONCE, reads that same text with Claude and with DeepSeek,
 * and compares the tenders field by field. Real API calls on both sides (shows in the usage dashboard).
 *
 *   node scripts/dev/compare-providers.mjs [--limit 30] [--urls urls.txt]
 * Needs CLAUDE_API_KEY and DEEPSEEK_API_KEY. Writes logs/compare-<time>.json with every disagreement.
 */

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : def; };
const LIMIT = parseInt(arg('limit', '30'), 10);
const MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5';
if (!process.env.CLAUDE_API_KEY || !process.env.DEEPSEEK_API_KEY) { console.error('Set CLAUDE_API_KEY and DEEPSEEK_API_KEY in .env first.'); process.exit(1); }
const anthropic = new Anthropic({ apiKey: process.env.CLAUDE_API_KEY });

// the fields that matter for a tender; each is reduced to a comparable string
const day = (v) => String(v || '').slice(0, 10);
const FIELDS = {
  tenderNumber: (d) => String(d.tenderNumber || '').trim().toLowerCase(),
  publishDate: (d) => day(d.publishDate),
  submissionDeadline: (d) => day(d.submissionDeadline),
  openingDate: (d) => day(d.openingDate),
  documentFeeAmount: (d) => (d.documentFeeAmount == null ? '' : String(Number(d.documentFeeAmount))),
  bidBondPercentage: (d) => (d.bidBondPercentage == null ? '' : String(Number(d.bidBondPercentage))),
  adTypeId: (d) => String(Number(d.adTypeId) || 0),
  categoryIds: (d) => [...(d.categoryIds || [])].map(Number).sort((a, b) => a - b).join(','),
  entity: (d) => String(d.entity || d.entityEn || '').replace(/\s+/g, ' ').trim().toLowerCase(),
};

async function urlList(pool) {
  const file = arg('urls');
  if (file) return fs.readFileSync(file, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const r = await pool.request().query('SELECT source_url, COUNT(*) n FROM tenders WHERE source_url IS NOT NULL GROUP BY source_url ORDER BY COUNT(*) DESC');
  return r.recordset.map((x) => x.source_url).filter((u) => /^https?:/i.test(u) && !socialPlatform(u));
}

async function readWith(provider, page, refs) {
  const warns = [];
  const warn = console.warn;
  console.warn = (...a) => { if (String(a[0]).startsWith('[deepseek]')) warns.push(a[0]); else warn(...a); };
  if (provider === 'deepseek') process.env.TEXT_PROVIDER = 'deepseek'; else delete process.env.TEXT_PROVIDER;
  const t0 = Date.now();
  try {
    const rows = await llmExtract(anthropic, MODEL, page, refs);
    return { rows, ms: Date.now() - t0, confirmed: rows.confirmed === true, fellBack: warns.length };
  } catch (err) {
    return { rows: [], ms: Date.now() - t0, error: String(err.message).split('\n')[0], fellBack: warns.length };
  } finally { console.warn = warn; }
}

const pool = await getPool();
const refs = await loadRefs(pool);
const urls = (await urlList(pool)).slice(0, LIMIT);
console.log(`Comparing Claude (${MODEL}) vs DeepSeek (${process.env.DEEPSEEK_MODEL || 'deepseek-flash'}) on ${urls.length} page(s)\n`);

const tot = { pages: 0, claudeRows: 0, dsRows: 0, matched: 0, claudeMs: 0, dsMs: 0, fellBack: 0, dsErrors: 0 };
const agree = { ...Object.fromEntries(Object.keys(FIELDS).map((f) => [f, 0])), categoryShared: 0 }; // categoryShared: at least one category in common
const diffs = [];

for (const url of urls) {
  let page;
  try { page = await renderPage(url, { sort: true, scroll: true }); } catch (e) { console.log(`skip  ${url}  (${String(e.message).split('\n')[0]})`); continue; }
  const [c, d] = await Promise.all([readWith('claude', page, refs), readWith('deepseek', page, refs)]);
  tot.pages++; tot.claudeRows += c.rows.length; tot.dsRows += d.rows.length; tot.claudeMs += c.ms; tot.dsMs += d.ms; tot.fellBack += d.fellBack; if (d.error) tot.dsErrors++;
  // pair the same tender across the two answers: by tender number, then by title, then 1-to-1 on a single-tender page
  const left = [...d.rows];
  const take = (pred) => { const i = left.findIndex(pred); return i < 0 ? null : left.splice(i, 1)[0]; };
  const num = (r) => String(r.tenderNumber || '').trim();
  const pairs = [];
  const unpaired = [];
  for (const cr of c.rows) {
    const dr = (num(cr) && take((r) => num(r) === num(cr))) || take((r) => dedupeKey(r) === dedupeKey(cr));
    if (dr) pairs.push([cr, dr]); else unpaired.push(cr);
  }
  if (unpaired.length === 1 && left.length === 1 && c.rows.length === 1) pairs.push([unpaired.pop(), left.pop()]);
  let m = pairs.length;
  tot.matched += m;
  for (const [cr, dr] of pairs) {
    for (const [f, get] of Object.entries(FIELDS)) {
      if (get(cr) === get(dr)) agree[f]++;
      else diffs.push({ url, kind: 'field', field: f, title: cr.tndrNameAr || cr.tndrNameEn, claude: get(cr), deepseek: get(dr) });
    }
    const cs = new Set((cr.categoryIds || []).map(Number));
    if (!cs.size && !(dr.categoryIds || []).length || (dr.categoryIds || []).some((x) => cs.has(Number(x)))) agree.categoryShared++;
  }
  for (const cr of unpaired) diffs.push({ url, kind: 'missing-in-deepseek', title: cr.tndrNameAr || cr.tndrNameEn });
  for (const r of left) diffs.push({ url, kind: 'extra-in-deepseek', title: r.tndrNameAr || r.tndrNameEn });
  console.log(`${String(c.rows.length).padStart(3)} vs ${String(d.rows.length).padStart(3)} rows  matched ${String(m).padStart(3)}  ${(c.ms / 1000).toFixed(1)}s vs ${(d.ms / 1000).toFixed(1)}s${d.fellBack ? '  [DeepSeek fell back to Claude]' : ''}${d.error ? '  DS ERROR ' + d.error : ''}  ${url}`);
}

const pct = (n, of) => (of ? `${((100 * n) / of).toFixed(1)}%` : 'n/a');
console.log(`\n── Summary: ${tot.pages} pages ──`);
console.log(`Rows found:      Claude ${tot.claudeRows}   DeepSeek ${tot.dsRows}   (same tender in both: ${tot.matched}, ${pct(tot.matched, tot.claudeRows)} of Claude's)`);
console.log(`Time:            Claude ${(tot.claudeMs / 1000).toFixed(0)}s   DeepSeek ${(tot.dsMs / 1000).toFixed(0)}s`);
console.log(`DeepSeek calls that fell back to Claude: ${tot.fellBack}   pages with a DeepSeek error: ${tot.dsErrors}`);
console.log('Field agreement on matched tenders:');
for (const f of Object.keys(agree)) console.log(`  ${f.padEnd(20)} ${pct(agree[f], tot.matched)}`);
const out = path.join(process.cwd(), 'logs', `compare-${Date.now()}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ tot, agree, diffs }, null, 2));
console.log(`\n${diffs.length} disagreement(s) written to ${out}`);
console.log('Spend for both runs is in the usage dashboard (kind url_extract).');
process.exit(0);

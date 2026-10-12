import { test } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tj-p1-'));
import assert from 'node:assert/strict';
const { isJunkRow, dateVerdict, NON_TENDER_LINK_RE, rankTenderLinks } = await import('../server/extract-url.mjs');
const { saveRunSummary, listLogs, logPath } = await import('../server/lib/run-log.mjs');

test('isJunkRow: job ad with a deadline is dropped, real tender / award kept', () => {
  assert.equal(isJunkRow({ rowKind: 'job_vacancy', kindConfidence: 75, submissionDeadline: '2026-11-01' }), true);
  assert.equal(isJunkRow({ rowKind: 'promo', kindConfidence: 60 }), false);
  assert.equal(isJunkRow({ rowKind: 'not_a_notice', kindConfidence: 80 }), true);
  assert.equal(isJunkRow({ rowKind: 'not_a_notice', kindConfidence: 80, submissionDeadline: '2026-11-01' }), false);
  assert.equal(isJunkRow({ rowKind: 'procurement_notice', kindConfidence: 99 }), false);
});

test('dateVerdict: range, undated, closed-undated', () => {
  const s = Date.parse('2026-10-05'), u = Date.parse('2026-10-10');
  assert.equal(dateVerdict({ publishDate: '2026-10-07' }, s, u), 'in');
  assert.equal(dateVerdict({ publishDate: '2026-10-04' }, s, u), 'older');
  assert.equal(dateVerdict({ publishDate: '2026-10-11' }, s, u), 'newer');
  assert.equal(dateVerdict({ publishDate: '2026-10-11' }, s, NaN), 'in');
  assert.equal(dateVerdict({ publishDate: '' }, s, u), 'undated');
  assert.equal(dateVerdict({ publishDate: '', deadline: '2020-01-01' }, s, u), 'older');
});

test('non-tender links are denied, tender links survive ranking', () => {
  assert.ok(NON_TENDER_LINK_RE.test('/CareerDetails/وظائف_شاغرة'));
  assert.ok(NON_TENDER_LINK_RE.test('/PhotoGalleryDetails/x'));
  assert.ok(NON_TENDER_LINK_RE.test('/research-fatwas/4512'));
  const out = rankTenderLinks([
    { href: 'https://a.jo/ar/tenders', text: 'العطاءات' },
    { href: 'https://a.jo/jobs/tenders', text: 'Tender jobs' },
  ], { base: 'https://a.jo/' });
  assert.deepEqual(out.map((o) => o.href), ['https://a.jo/ar/tenders']);
});

test('run summary is saved and listed for download', () => {
  const name = saveRunSummary('test-phase1', { ok: true });
  assert.ok(listLogs().some((l) => l.name === name));
  assert.ok(logPath(name));
  assert.equal(logPath('../x.json'), null);
});

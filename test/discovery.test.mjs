import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'tj-logs-'));
const { rankTenderLinks, CHILD_RE } = await import('../server/extract-url.mjs');
const { openRunLog, purgeOldLogs, listLogs, logPath, LOG_DIR } = await import('../server/lib/run-log.mjs');

test('rankTenderLinks: tender links first, archive/other-site/self dropped', () => {
  const base = 'https://x.jo/ar/page';
  const out = rankTenderLinks([
    { href: 'https://x.jo/ar/modules/tenders', text: 'العطاءات المطروحة' },
    { href: 'https://x.jo/ar/archivedtenders', text: 'العطاءات المنتهية' },
    { href: 'https://other.jo/tenders', text: 'Tenders' },
    { href: 'https://x.jo/ar/page', text: 'Tenders' },
    { href: 'https://x.jo/about', text: 'About us' },
  ], { exclude: [base], base });
  assert.deepEqual(out.map((o) => o.href), ['https://x.jo/ar/modules/tenders']);
});

test('CHILD_RE: NewsView.aspx?NewsId=43 is a detail page', () => {
  assert.ok(CHILD_RE.test('https://dhmw.jaf.mil.jo/NewsView.aspx?NewsId=43'));
});

test('run logs: written, listed, path-traversal blocked, kept forever by default', () => {
  const log = openRunLog('batch', 'JO-test');
  log('INFO', 'hello');
  assert.match(fs.readFileSync(log.file, 'utf8'), /INFO\s+hello/);
  assert.equal(listLogs().length, 1);
  assert.equal(logPath('../secret.log'), null);
  assert.ok(logPath('batch-JO-test.log'));
  const old = new Date(Date.now() - 8 * 86400_000);
  fs.utimesSync(log.file, old, old);
  assert.equal(purgeOldLogs(), 0); // LOG_RETENTION_DAYS unset = keep everything
  assert.equal(listLogs().length, 1);
  fs.rmSync(LOG_DIR, { recursive: true, force: true });
});

test('datesIn: both orders, separators, Arabic digits; ignores junk', async () => {
  const { datesIn } = await import('../server/extract-url.mjs');
  const d = (y, m, dd) => Date.UTC(y, m - 1, dd);
  assert.deepEqual(datesIn('2026/09/30 - 2026/10/26'), [d(2026, 9, 30), d(2026, 10, 26)]);
  assert.deepEqual(datesIn('نشر بتاريخ 30-9-2026'), [d(2026, 9, 30)]);
  assert.deepEqual(datesIn('٣٠/٩/٢٠٢٦'), [d(2026, 9, 30)]);
  assert.deepEqual(datesIn('12/25/2026'), [d(2026, 12, 25)]); // impossible day-first → month-first
  assert.deepEqual(datesIn('tender 55/2026 and phone 962-6-123-4567 and 99/99/2026'), []);
});

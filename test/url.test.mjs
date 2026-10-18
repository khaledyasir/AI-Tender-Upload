import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  norm,
  dedupeKey,
  pubMs,
  toTender,
  CHILD_RE,
  DOC_URL_RE,
  NOISE_RE,
  sameHost,
  assertFetchableUrl,
} from '../server/extract-url.mjs';

const rejects = (p) => p.then(() => false, () => true);

test('assertFetchableUrl: blocks loopback / private / link-local / metadata', async () => {
  assert.equal(await rejects(assertFetchableUrl('http://127.0.0.1/x')), true);
  assert.equal(await rejects(assertFetchableUrl('http://localhost:3010/api')), true);
  assert.equal(await rejects(assertFetchableUrl('http://169.254.169.254/latest/meta-data/')), true);
  assert.equal(await rejects(assertFetchableUrl('http://10.0.0.5/')), true);
  assert.equal(await rejects(assertFetchableUrl('http://192.168.1.1/')), true);
  assert.equal(await rejects(assertFetchableUrl('http://[::1]/')), true);
  assert.equal(await rejects(assertFetchableUrl('ftp://example.com/')), true);
  assert.equal(await rejects(assertFetchableUrl('not a url')), true);
});

test('assertFetchableUrl: allows a normal public URL', async () => {
  assert.equal(await rejects(assertFetchableUrl('https://example.com/tenders')), false);
});

test('norm: lowercases, collapses whitespace, drops punctuation (incl. Arabic comma)', () => {
  assert.equal(norm('  Supply,  of   Parts. '), 'supply of parts');
  assert.equal(norm('توريد، قطع (غيار)'), 'توريد قطع غيار');
  assert.equal(norm(null), '');
});

test('dedupeKey: title first, number fallback, empty → ""', () => {
  assert.equal(dedupeKey({ tndrNameAr: 'توريد أجهزة', tenderNumber: '2026/9' }), 'توريد أجهزة');
  assert.equal(dedupeKey({ tenderNumber: '2026/9' }), '2026/9');
  assert.equal(dedupeKey({}), '');
});

test('pubMs: date-only, ISO datetime, blank, garbage', () => {
  assert.equal(pubMs('2026-09-07'), Date.parse('2026-09-07'));
  assert.equal(pubMs('2026-09-07T13:00:00+03:00'), Date.parse('2026-09-07'));
  assert.equal(pubMs(''), null);
  assert.equal(pubMs('not a date'), null);
  assert.equal(pubMs(null), null);
});

test('toTender: maps fields, uppercases country, composes fee + bid bond', () => {
  const t = toTender(
    {
      tenderNumber: '2026/36',
      tndrNameAr: 'توريد',
      tndrNameEn: 'Supply',
      countryOfOrigin: 'jo',
      submissionDeadline: '2026-09-21T13:00:00',
      documentFeeAmount: 25,
      documentFeeCurrency: 'JOD',
      bidBondPercentage: 3,
      confidence: 90,
    },
    { sourceUrl: 'https://x.example/p', docLinks: ['https://x.example/a.pdf', 'https://x.example/b.pdf'] },
  );
  assert.equal(t.country, 'JO');
  assert.equal(t.deadline, '2026-09-21T13:00:00');
  assert.equal(t.tenderPrice, '25 JOD');
  assert.equal(t.bidBond, '3%');
  assert.equal(t.attachment, 'https://x.example/a.pdf');
  assert.deepEqual(t.attachmentUrls, ['https://x.example/a.pdf', 'https://x.example/b.pdf']);
  assert.equal(t.sourceUrl, 'https://x.example/p');
});

test('toTender: fallbackCountry when the model gives none; empty publishDate stays empty', () => {
  const t = toTender({ tndrNameAr: 'x', tndrNameEn: 'x', confidence: 1 }, { docLinks: [], fallbackCountry: 'ae' });
  assert.equal(t.country, 'AE');
  assert.equal(t.publishDate, '');
  assert.equal(t.tenderPrice, '');
  assert.equal(t.attachment, '');
});

test('CHILD_RE: single-tender detail URLs match; a bare index does not', () => {
  assert.ok(CHILD_RE.test('https://aabu.edu.jo/AR/.../AnnouncementsDetails.aspx?ItemId=398'));
  assert.ok(CHILD_RE.test('https://jafdop.jaf.mil.jo/BuyingTender/Index/1234'));
  assert.ok(CHILD_RE.test('https://x.example/notice?id=5'));
  assert.ok(!CHILD_RE.test('https://jafdop.jaf.mil.jo/Home/Bidding'));
});

test('DOC_URL_RE: extensionless download endpoints', () => {
  assert.ok(DOC_URL_RE.test('https://jafdop.jaf.mil.jo/home/DownloadPdf/1227'));
  assert.ok(DOC_URL_RE.test('https://x.example/download/9'));
  assert.ok(!DOC_URL_RE.test('https://x.example/notice/9'));
});

test('NOISE_RE: never-open links', () => {
  assert.ok(NOISE_RE.test('https://x.example/account/logout'));
  assert.ok(NOISE_RE.test('https://x.example/theme/site.css'));
  assert.ok(NOISE_RE.test('mailto:info@x.example'));
  assert.ok(!NOISE_RE.test('https://x.example/tenders/list'));
});

test('sameHost', () => {
  assert.ok(sameHost('https://x.example/a', 'https://x.example/b?q=1'));
  assert.ok(!sameHost('https://x.example', 'https://y.example'));
  assert.ok(!sameHost('not a url', 'https://x.example'));
});

test('isHollowResult: menu-card rows with no number/dates are hollow, real tenders are not', async () => {
  const { isHollowResult } = await import('../server/extract-url.mjs');
  assert.equal(isHollowResult([]), false);
  assert.equal(isHollowResult([{ tndrNameAr: 'عطاءات مديرية المشتريات الدفاعية' }]), true);
  assert.equal(isHollowResult([{ tndrNameAr: 'x' }, { tenderNumber: '12/2026' }]), false);
  assert.equal(isHollowResult([{ deadline: '2026-11-01' }]), false);
});

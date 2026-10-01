import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normName, bestMatches, autoMatch, searchRows, applyRefs, refRow, AUTO_LINK } from '../server/lib/matching.mjs';

const pubs = JSON.parse(readFileSync(new URL('../shared/reference/publishers.json', import.meta.url), 'utf8')).map(refRow);

test('normName: alef/hamza/taa-marbuta/diacritics/tatweel/digits fold together', () => {
  assert.equal(normName('جامعة اليرموك'), normName('جَامِعَـه  اليرموك'));
  assert.equal(normName('أمانة عمّان'), normName('امانه عمان'));
  assert.equal(normName('Ministry of Health!'), 'ministry of health');
});

test('autoMatch: same publisher written differently links, a different one does not', () => {
  const tafila = pubs.find((p) => p.en === 'Tafila Technical University');
  assert.equal(autoMatch(pubs, ['جامعة الطفيلة التقنية'], 'JO')?.id, tafila.id);
  assert.equal(autoMatch(pubs, ['TAFILA  technical university'], 'JO')?.id, tafila.id);
  assert.equal(autoMatch(pubs, ['Completely Unknown Widgets Co'], 'JO'), null);
});

test('autoMatch: a match in another country is only a suggestion, never auto-linked', () => {
  const jo = pubs.find((p) => p.region === 'JO');
  assert.equal(autoMatch(pubs, [jo.ar], 'SA'), null);
  assert.ok(bestMatches(pubs, [jo.ar], 'SA').length > 0);
});

test('Global (WW) tenders are not country-scoped', () => {
  const sa = pubs.find((p) => p.region === 'SA');
  assert.equal(autoMatch(pubs, [sa.ar], 'WW')?.id, sa.id);
  assert.ok(searchRows(pubs, '', 'WW', 50).some((r) => r.region === 'SA') || searchRows(pubs, sa.ar, 'WW').some((r) => r.id === sa.id));
});

test('searchRows: prefix, substring and empty query', () => {
  assert.ok(searchRows(pubs, 'جامعة اليرم', 'JO').some((r) => r.en === 'Al Yarmouk University'));
  assert.ok(searchRows(pubs, 'yarmouk', 'JO').some((r) => r.en === 'Al Yarmouk University'));
  assert.equal(searchRows(pubs, '', 'JO', 10).length, 10);
});

test('applyRefs: validates ids, caps categories at 10, derives ad type from notice text', () => {
  const refs = {
    publishers: pubs,
    adTypes: [{ id: 1, en: 'Invitation for Bid - IFB', ar: 'عطاء' }, { id: 4, en: 'Prequalification Notice', ar: 'التأهيل المسبق' }]
      .map((a) => ({ ...a, _ar: refRow({ nameAr: a.ar }) ._ar, _en: refRow({ nameEn: a.en })._en })),
    categories: Array.from({ length: 15 }, (_, i) => ({ id: i + 1, en: 'c', ar: 'c', parentId: 0 })),
  };
  const t = applyRefs(refs, { country: 'JO', noticeType: 'تأهيل مسبق', categoryIds: [99, 3, 3, ...Array.from({ length: 14 }, (_, i) => i + 1)], entityName: 'جامعة اليرموك' });
  assert.equal(t.adTypeId, 4);
  assert.equal(t.categoryIds.length, 10);
  assert.ok(!t.categoryIds.includes(99));
  assert.equal(t.categoryId, 3);
  assert.ok(t.entityId > 0);
  assert.ok(AUTO_LINK > 0.5);
});

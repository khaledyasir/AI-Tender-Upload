import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseTendersJson,
  salvageTenderObjects,
  normaliseTender,
  rowKey,
  IMG_PATH_RE,
  diffTender,
} from '../server/lib/extraction.mjs';

test('parseTendersJson: plain object', () => {
  assert.deepEqual(parseTendersJson('{"tenders":[{"tenderNumber":"1"}]}'), {
    tenders: [{ tenderNumber: '1' }],
  });
});

test('parseTendersJson: ```json fenced', () => {
  const txt = 'here you go:\n```json\n{"tenders":[{"a":1}]}\n```\nthanks';
  assert.deepEqual(parseTendersJson(txt), { tenders: [{ a: 1 }] });
});

test('parseTendersJson: prose before/after the object', () => {
  const txt = 'The result is {"tenders":[{"n":"2024/7"}]}, done.';
  assert.deepEqual(parseTendersJson(txt), { tenders: [{ n: '2024/7' }] });
});

test('parseTendersJson: braces inside an Arabic string value', () => {
  const txt = '{"tenders":[{"descriptionAr":"توريد {مواد} كهربائية"}]}';
  assert.equal(parseTendersJson(txt).tenders[0].descriptionAr, 'توريد {مواد} كهربائية');
});

test('parseTendersJson: garbage / empty → null', () => {
  assert.equal(parseTendersJson('not json at all'), null);
  assert.equal(parseTendersJson(''), null);
  assert.equal(parseTendersJson('{"other":[]}'), null); // no tenders array
});

test('salvageTenderObjects: keeps complete objects from a truncated tail', () => {
  const txt =
    '{"tenders":[{"tenderNumber":"1","tndrNameAr":"أ"},{"tenderNumber":"2","tndrNameAr":"ب"},{"tenderNumber":"3","tndrN';
  const out = salvageTenderObjects(txt);
  assert.equal(out.length, 2);
  assert.equal(out[1].tenderNumber, '2');
});

test('salvageTenderObjects: brace and escaped quote inside a string', () => {
  const txt = '{"tenders":[{"t":"a \\"quote\\" and } brace"},{"t":"second"';
  const out = salvageTenderObjects(txt);
  assert.equal(out.length, 1);
  assert.equal(out[0].t, 'a "quote" and } brace');
});

test('salvageTenderObjects: no tenders anchor → []', () => {
  assert.deepEqual(salvageTenderObjects('{"rows":[{"a":1}]}'), []);
  assert.deepEqual(salvageTenderObjects(''), []);
});

test('normaliseTender: fills defaults and coerces confidence', () => {
  const t = normaliseTender({}, '2026-01-01');
  assert.equal(t.tenderNumber, '');
  assert.equal(t.publishDate, '2026-01-01');
  assert.equal(t.tenderStatus, 'New');
  assert.equal(t.noticeType, 'عطاء');
  assert.equal(t.confidence, 0);
});

test('normaliseTender: title aliases + invalid status → New', () => {
  const t = normaliseTender(
    { titleEn: 'Supply', titleAr: 'توريد', tenderStatus: 'Bogus', confidence: '77' },
    '2026-01-01',
  );
  assert.equal(t.tndrNameEn, 'Supply');
  assert.equal(t.tndrNameAr, 'توريد');
  assert.equal(t.tenderStatus, 'New');
  assert.equal(t.confidence, 77);
});

test('normaliseTender: keeps a real publish date', () => {
  const t = normaliseTender({ publishDate: '2025-12-09' }, '2026-01-01');
  assert.equal(t.publishDate, '2025-12-09');
});

test('rowKey: stable shape, trimmed + sliced', () => {
  assert.equal(rowKey({ tenderNumber: ' 7 ', tndrNameAr: '  توريد ', tndrNameEn: '  SUPPLY ' }), '7|توريد|supply');
  assert.equal(rowKey({}), '||');
});

test('IMG_PATH_RE: local image yes, pdf/doc/external no', () => {
  assert.ok(IMG_PATH_RE.test('/data/JO/tenders/1699999999_0.jpg'));
  assert.ok(IMG_PATH_RE.test('/data/SA/tenders/x.PNG'));
  assert.ok(!IMG_PATH_RE.test('/data/JO/tenders/x.pdf'));
  assert.ok(!IMG_PATH_RE.test('/data/JO/tenders/x.docx'));
  assert.ok(!IMG_PATH_RE.test('https://portal.example/file.jpg'));
});

test('diffTender: identical → no change', () => {
  const a = { deadline: '2026-10-01', tenderPrice: '25 JOD', noticeType: 'مناقصة' };
  assert.deepEqual(diffTender(a, { ...a }), { changed: false });
});

test('diffTender: later deadline → Extended', () => {
  const r = diffTender(
    { deadline: '2026-10-01', tenderPrice: '25 JOD', noticeType: 'مناقصة' },
    { deadline: '2026-10-15', tenderPrice: '25 JOD', noticeType: 'مناقصة' },
  );
  assert.equal(r.changed, true);
  assert.equal(r.status, 'Extended');
  assert.deepEqual(r.fields, ['deadline']);
});

test('diffTender: price change → Modified', () => {
  const r = diffTender(
    { deadline: '2026-10-01', tenderPrice: '25 JOD' },
    { deadline: '2026-10-01', tenderPrice: '40 JOD' },
  );
  assert.equal(r.status, 'Modified');
  assert.deepEqual(r.fields, ['tenderPrice']);
});

test('diffTender: cancellation notice → Cancelled even with no field diff', () => {
  const r = diffTender(
    { deadline: '2026-10-01', noticeType: 'مناقصة' },
    { deadline: '2026-10-01', noticeType: 'اشعار الالغاء' },
  );
  assert.equal(r.changed, true);
  assert.equal(r.status, 'Cancelled');
});

test('diffTender: blank incoming fields are ignored', () => {
  const r = diffTender(
    { deadline: '2026-10-01', tenderPrice: '25 JOD', noticeType: 'مناقصة' },
    { deadline: '', tenderPrice: '', noticeType: '' },
  );
  assert.deepEqual(r, { changed: false });
});

test('mergeDuplicateRows: copies of one tender merge by majority, distinct tenders stay apart', async () => {
  const { mergeDuplicateRows } = await import('../server/lib/extraction.mjs');
  const row = (o) => ({ tenderNumber: '', tndrNameAr: '', tndrNameEn: '', deadline: '', tenderPrice: '', entity: '', ...o });
  const kar = 'استثمار كفتيريا مستشفى الامير علي بن الحسين العسكري/الكرك';
  const maf = 'استثمار كفتيريا مستشفى الملك طلال العسكري/المفرق';
  const out = mergeDuplicateRows([
    row({ tenderNumber: 'ع س ش/83/2026', tndrNameAr: 'اعمال انشاء مصعد كهربائي ضباط القوات المسلحة/الزرقاء', deadline: '2026-11-23', tenderPrice: '75 JOD' }),
    row({ tenderNumber: 'ع س ش/82/2026', tndrNameAr: 'اعمال انشاء مصعد كهربائي ضباط القوات المسلحة/الزرقاء' }),
    row({ tenderNumber: 'ع س ش/83/2026', tndrNameAr: 'اعمال انشاء مصعد كهربائي ضباط القوات المسلحة / الزرقاء', deadline: '2026-11-23' }),
    row({ tenderNumber: 'ع س ش/89/2026', tndrNameAr: kar, deadline: '2026-11-23' }),
    row({ tenderNumber: 'ع س ش/38/2026', tndrNameAr: maf, deadline: '2026-11-23' }), // same words as kar except the hospital: a different tender
    row({ tenderNumber: '183/ع م', tndrNameAr: 'شراء المواد اللازمة لتحديث نظام المناداة في مركز اصلاح وتأهيل ماركا المدني' }),
    row({ tenderNumber: '183/ع م/أنظمة/2026', tndrNameAr: 'شراء المواد اللازمة لتحديث نظام المناداة في مركز اصلاح وتأهيل ماركا المدني', tenderPrice: '75 JOD' }),
    row({ tenderNumber: '', tndrNameAr: 'شراء المواد اللازمة لتحديث نظام المناداة في مركز اصلاح وتأهيل ماركا المدني' }),
  ]);
  assert.equal(out.length, 4);
  const by = (n) => out.find((r) => r.tenderNumber === n);
  assert.equal(by('ع س ش/83/2026').deadline, '2026-11-23'); // 83 beats 82 two to one
  assert.equal(by('ع س ش/83/2026').tenderPrice, '75 JOD'); // a blank is filled from another copy
  assert.ok(by('ع س ش/89/2026') && by('ع س ش/38/2026')); // two cafeterias are not one tender
  assert.equal(by('183/ع م/أنظمة/2026').tenderPrice, '75 JOD'); // the cut-short number joined the full one
  // a different number on the same subject is another tender (a re-tender), never merged
  const two = mergeDuplicateRows([row({ tenderNumber: '2026/10', tndrNameEn: 'Supply of pipes for the water network' }), row({ tenderNumber: '2026/55', tndrNameEn: 'Supply of pipes for the water network' })]);
  assert.equal(two.length, 2);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toIsoDate, approvalProblems, toExportPayload } from '../server/lib/export.mjs';

test('toIsoDate: ISO, day-first, Arabic digits, times, junk', () => {
  assert.equal(toIsoDate('2026-10-05'), '2026-10-05');
  assert.equal(toIsoDate('2026/10/5 14:30'), '2026-10-05');
  assert.equal(toIsoDate('05/10/2026'), '2026-10-05');
  assert.equal(toIsoDate('٠٥-١٠-٢٠٢٦'), '2026-10-05');
  assert.equal(toIsoDate('31/02/2026'), '');
  assert.equal(toIsoDate('N/A'), '');
  assert.equal(toIsoDate(''), '');
});

const ok = {
  id: 7, tndrNameAr: 'عطاء', tndrNameEn: 'Tender', publishDate: '2026-09-19', deadline: '2026-10-05',
  entityName: 'Ministry', entityId: 3, adTypeId: 1, sourceId: 2, country: 'JO', sourceUrl: 'https://x.test/t/1', categoryIds: [45, 255],
};

test('approvalProblems: complete tender passes; each Required field is enforced', () => {
  assert.deepEqual(approvalProblems(ok), []);
  assert.deepEqual(approvalProblems({ ...ok, tndrNameAr: ' ' }), ['tndrNameAr']);
  assert.deepEqual(approvalProblems({ ...ok, deadline: 'N/A' }), ['deadline']);
  assert.deepEqual(approvalProblems({ ...ok, adTypeId: 0 }), ['adTypeId']);
  assert.deepEqual(approvalProblems({ ...ok, categoryIds: [] }), ['categoryIds']);
  assert.deepEqual(approvalProblems({ ...ok, categoryIds: Array.from({ length: 11 }, (_, i) => i + 1) }), ['categoryIds']);
  assert.deepEqual(approvalProblems({ ...ok, sourceUrl: '', attachment: '' }), ['sourceUrl']);
  assert.deepEqual(approvalProblems({ ...ok, sourceUrl: '', attachment: '/data/JO/tenders/1.png' }), []);
});

test('toExportPayload: PDF field names, live ids, absolute attachment urls, cap of 10', () => {
  const p = toExportPayload({
    ...ok, tenderNumber: 'IT-1', entityLiveId: 10009, entityTypeId: 1, sourceLiveId: 3, tenderStatus: 'Extended',
    attachment: '/data/JO/tenders/1.png', attachmentUrls: Array.from({ length: 12 }, (_, i) => `https://f.test/${i}.pdf`),
  }, 'https://app.test/');
  assert.equal(p.tender_id, 7);
  assert.equal(p.publisher_id, 10009);
  assert.equal(p.tender_type_id, null);
  assert.equal(p.country_id, 77);
  assert.equal(p.resource_id, 3);
  assert.equal(p.status_id, 4);
  assert.deepEqual(p.category_ids, [45, 255]);
  assert.equal(p.attachments.length, 10);
  assert.equal(p.attachments[0].url, 'https://app.test/data/JO/tenders/1.png');
  assert.equal(p.image_url, 'https://app.test/data/JO/tenders/1.png');
  assert.equal(p.attachments[1].file_name, '0.pdf');
  assert.equal(p.country_code, 'jo');
  assert.equal(p.attachments[1].title, '0.pdf');
});

test('export: global tenders, optional country id, single details field, live column limits', () => {
  const g = toExportPayload({ ...ok, country: 'WW', descriptionAr: 'ع', descriptionEn: 'E' }, 'https://a.test', { JO: 77 });
  assert.equal(g.country_code, 'global');
  assert.equal(g.details, 'ع\n\nE');
  assert.equal(g.country_id, 77);
  assert.equal(toExportPayload({ ...ok, country: 'SA' }, 'https://a.test', { SA: 110 }).country_id, 110);
  assert.equal(toExportPayload({ ...ok, descriptionAr: 'same', descriptionEn: 'same' }, 'https://a.test').details, 'same');
  assert.deepEqual(approvalProblems({ ...ok, tenderPrice: 'x'.repeat(51) }), ['tenderPrice']);
  const longImg = toExportPayload({ ...ok, attachment: `/data/JO/${'a'.repeat(260)}.png` }, 'https://a.test');
  assert.equal(longImg.image_url, '');
});

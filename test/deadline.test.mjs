import test from 'node:test';
import assert from 'node:assert/strict';
import { fillDeadline } from '../server/lib/matching.mjs';
import { weekAfter } from '../src/lib.ts';
import { pubMs, dateVerdict } from '../server/extract-url.mjs';

test('fillDeadline: blank deadline becomes publish date + 7 days, a real one is kept', () => {
  assert.equal(fillDeadline({ publishDate: '2026-10-14', deadline: '' }).deadline, '2026-10-21');
  assert.equal(fillDeadline({ publishDate: '25/12/2026', deadline: '' }).deadline, '2027-01-01');
  assert.equal(fillDeadline({ publishDate: '2026-10-14', deadline: '2027-01-24' }).deadline, '2027-01-24');
  assert.equal(fillDeadline({ publishDate: '', deadline: '' }).deadline, '');
});

test('weekAfter: same rule on the client', () => {
  assert.equal(weekAfter('2026-10-14'), '2026-10-21');
  assert.equal(weekAfter('٢٠٢٦/١٠/٢٥'), '2026-11-01');
  assert.equal(weekAfter('garbage'), '');
});

test('date filter: day-first and Arabic-digit publish dates are understood, not treated as "no date"', () => {
  assert.equal(pubMs('14/10/2026'), Date.parse('2026-10-14'));
  assert.equal(pubMs('١٤/١٠/٢٠٢٦'), Date.parse('2026-10-14'));
  assert.equal(pubMs('not a date'), null);
  const since = Date.parse('2026-10-10');
  assert.equal(dateVerdict({ publishDate: '05/10/2026' }, since, NaN), 'older');
  assert.equal(dateVerdict({ publishDate: '12/10/2026' }, since, NaN), 'in');
});

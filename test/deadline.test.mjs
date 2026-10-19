import test from 'node:test';
import assert from 'node:assert/strict';
import { fillDeadline } from '../server/lib/matching.mjs';
import { weekAfter } from '../src/lib.ts';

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

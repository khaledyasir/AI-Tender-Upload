import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toISODate, extractLinks } from '../src/lib.ts';

test('toISODate: ISO, day-first, Arabic digits, junk', () => {
  assert.equal(toISODate('2026-10-05'), '2026-10-05');
  assert.equal(toISODate('2026-10-05T12:00:00.000Z'), '2026-10-05');
  assert.equal(toISODate('5/10/2026'), '2026-10-05');
  assert.equal(toISODate('٠٥/١٠/٢٠٢٦'), '2026-10-05');
  assert.equal(toISODate('soon'), '');
  assert.equal(toISODate(undefined), '');
});

test('extractLinks: mixed separators, dedupe, ignores non-links', () => {
  const out = extractLinks('https://a.jo/x, https://b.jo/y\nhttp://a.jo/z https://a.jo/x notalink');
  assert.deepEqual(out, ['https://a.jo/x', 'https://b.jo/y', 'http://a.jo/z']);
});

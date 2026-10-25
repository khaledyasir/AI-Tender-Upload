import test from 'node:test';
import assert from 'node:assert/strict';
import { attributeByRow } from '../server/extract-url.mjs';

const row = (ar, en = '', number = '') => ({ d: { tndrNameAr: ar, tndrNameEn: en, tenderNumber: number } });

test('each file goes to the tender whose row it sits in, ignoring menu files and rows without one', () => {
  const rows = [row('شراء احبار ودرمات'), row('شراء طابعات ليزر'), row('الدعم الفني لقواعد بيانات اوراكل')];
  const docRows = [
    { href: 'https://x/menu.pdf', text: 'موازنة الدائرة 2026' },            // a menu file: matches nobody
    { href: 'https://x/inks.pdf', text: 'شراء احبار ودرمات 159 ك.ب عرض وتحميل' },
    { href: 'https://x/printers.pdf', text: 'شراء طابعات ليزر 108 ك.ب عرض وتحميل' },
  ];
  assert.equal(attributeByRow(rows, docRows), 2);
  assert.deepEqual(rows[0].docLinks, ['https://x/inks.pdf']);
  assert.deepEqual(rows[1].docLinks, ['https://x/printers.pdf']);
  assert.equal(rows[2].docLinks, undefined);
});

test('a row naming two tenders is ambiguous and attaches nothing; site-wide files are excluded', () => {
  const rows = [row('شراء احبار ودرمات'), row('شراء طابعات ليزر')];
  const both = { href: 'https://x/both.pdf', text: 'شراء احبار ودرمات و شراء طابعات ليزر' };
  assert.equal(attributeByRow(rows, [both]), 0);
  const one = { href: 'https://x/side.pdf', text: 'شراء احبار ودرمات' };
  assert.equal(attributeByRow(rows, [one], new Set(['https://x/side.pdf'])), 0);
});

test('a tender number alone is enough, and several files in one row all attach', () => {
  const rows = [row('', '', '2026/15')];
  const docRows = [{ href: 'https://x/a.pdf', text: 'Ref 2026/15 specs' }, { href: 'https://x/b.pdf', text: 'Ref 2026/15 specs' }];
  assert.equal(attributeByRow(rows, docRows), 1);
  assert.deepEqual(rows[0].docLinks, ['https://x/a.pdf', 'https://x/b.pdf']);
});

test('a title-only row that carries its own file is a real tender, not a menu card', async () => {
  const { isHollowResult } = await import('../server/extract-url.mjs');
  assert.equal(isHollowResult([{ tndrNameAr: 'شراء احبار', attachmentUrls: ['https://x/inks.pdf'] }]), false);
});

test('datesIn reads month-name dates (English and Arabic) as well as numeric ones', async () => {
  const { datesIn } = await import('../server/extract-url.mjs');
  const d = (y, m, day) => Date.UTC(y, m - 1, day);
  assert.deepEqual(datesIn('Contract Award\tEnglish\tOctober 23, 2026'), [d(2026, 10, 23)]);
  assert.deepEqual(datesIn('Published 5 March 2026 and Mar 7th, 2026'), [d(2026, 3, 5), d(2026, 3, 7)]);
  assert.deepEqual(datesIn('بتاريخ 14 تشرين الأول 2026'), [d(2026, 10, 14)]);
  assert.deepEqual(datesIn('بتاريخ 3 مايو 2026'), [d(2026, 5, 3)]);
  assert.deepEqual(datesIn('14/10/2026'), [d(2026, 10, 14)]);
  assert.deepEqual(datesIn('Section 12 to 2026 plans'), []);
});

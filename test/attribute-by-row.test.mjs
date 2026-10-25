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

test("attributeLinkByRow: a tender gets the link in its own row, not the list page's", async () => {
  const { attributeLinkByRow } = await import('../server/extract-url.mjs');
  const rows = [row('Construction of Multi-purpose Shelter in Likoma', 'Construction of Multi-purpose Shelter in Likoma'), row('Supply of laptops and printers for schools')];
  const list = 'https://site.org/en/procurement';
  const rowLinks = [
    { href: 'https://site.org/en/procurement-detail/OP001', label: 'Construction of Multi-purpose Shelter in Likoma', text: 'Construction of Multi-purpose Shelter in Likoma Malawi Contract Award' },
    { href: 'https://site.org/en/country/malawi', label: 'Malawi', text: 'Construction of Multi-purpose Shelter in Likoma Malawi Contract Award' },
    { href: 'https://other.org/x', label: 'x', text: 'Supply of laptops and printers for schools' },   // another site: ignored
  ];
  rows.forEach((r) => { r.sourceUrl = list; });
  attributeLinkByRow(rows, rowLinks, list);
  assert.equal(rows[0].sourceUrl, 'https://site.org/en/procurement-detail/OP001');
  assert.equal(rows[1].sourceUrl, list);
});

test('landedOnHome: a deep link bounced to the front page, but not a normal redirect', async () => {
  const { landedOnHome } = await import('../server/extract-url.mjs');
  assert.equal(landedOnHome('https://a.gov/Tenders/Details?id=5', 'https://a.gov/'), true);
  assert.equal(landedOnHome('https://a.gov/Tenders/Details?id=5', 'https://a.gov/ar/home'), true);
  assert.equal(landedOnHome('https://a.gov/Tenders', 'https://a.gov/Tenders/List'), false);
  assert.equal(landedOnHome('https://a.gov/', 'https://a.gov/'), false);
});

test('findFullListLink: the "notices list" link qualifies; project list, news, read-more and other sites do not', async () => {
  const { findFullListLink } = await import('../server/extract-url.mjs');
  const page = 'https://projects.worldbank.org/en/projects-operations/projects-home';
  const a = (href, text) => ({ href, text });
  const anchors = [
    a('https://projects.worldbank.org/en/projects-operations/projects-list', 'PROJECT LIST'),
    a('https://www.worldbank.org/ext/en/news', 'All News'),
    a('https://projects.worldbank.org/en/contact', 'Read more'),
    a('https://elsewhere.org/tenders', 'View all tenders'),
    a('https://projects.worldbank.org/en/projects-operations/procurement?showrecent=true&srce=notices', 'NOTICES LIST'),
  ];
  assert.equal(findFullListLink(anchors, page), anchors[4].href);
  assert.equal(findFullListLink(anchors.slice(0, 4), page), null);
  assert.equal(findFullListLink([a('/ar/tenders-all', 'عرض جميع العطاءات')].map((x) => ({ ...x, href: 'https://x.gov/ar/tenders-all' })), 'https://x.gov/ar/home'), 'https://x.gov/ar/tenders-all');
});

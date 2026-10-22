import test from 'node:test';
import assert from 'node:assert/strict';
import { linksInText, repairUrl } from '../server/lib/links-from-file.mjs';

const ROW = 'https://www.facebook.com/Albostanhcs2016/,Facebook,https://rss.app/feeds/ydGwzLVkQuyQfRRa.xml,True,OK';

test('a CSV row with a Facebook page and its rss.app feed gives just the clean page address', () => {
  assert.deepEqual(linksInText(ROW), ['https://www.facebook.com/Albostanhcs2016']);
  assert.deepEqual(linksInText(`name,link,feed,ok\n${ROW}\nhttps://www.facebook.com/Other/,Facebook,https://rss.app/feeds/zzz.xml,True,OK`),
    ['https://www.facebook.com/Albostanhcs2016', 'https://www.facebook.com/Other']);
});

test('real links with commas, and ordinary lists, are left alone', () => {
  assert.deepEqual(linksInText('https://maps.example.com/place/Foo,+Bar'), ['https://maps.example.com/place/Foo,+Bar']);
  assert.deepEqual(linksInText('https://a.jo/x,https://b.jo/y'), ['https://a.jo/x', 'https://b.jo/y']);
});

test('repairUrl: tidy form of a broken-looking link', () => {
  assert.equal(repairUrl(ROW), 'https://www.facebook.com/Albostanhcs2016');
  assert.equal(repairUrl('https://www.facebook.com/Page/?ref=x'), 'https://www.facebook.com/Page');
  assert.equal(repairUrl('https://tenders.gov.jo/list/'), 'https://tenders.gov.jo/list/');
});

test('alternateWww: adds or removes www, leaves IPs and bare words alone', async () => {
  const { alternateWww } = await import('../server/lib/links-from-file.mjs');
  assert.equal(alternateWww('http://www.cdd.gov.jo/tender.aspx'), 'http://cdd.gov.jo/tender.aspx');
  assert.equal(alternateWww('https://cdd.gov.jo/'), 'https://www.cdd.gov.jo/');
  assert.equal(alternateWww('http://10.0.0.5/x'), '');
  assert.equal(alternateWww('http://localhost/x'), '');
});

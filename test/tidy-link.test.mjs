import test from 'node:test';
import assert from 'node:assert/strict';
import { tidyLink, cleanLinks } from '../src/lib.ts';

test('tidyLink: CSV leftovers cut, feeds dropped, social slash removed, clean links untouched', () => {
  const bad = 'https://www.facebook.com/Albostanhcs2016/,Facebook,https://rss.app/feeds/ydGwzLVkQuyQfRRa.xml,True,OK';
  assert.equal(tidyLink(bad), 'https://www.facebook.com/Albostanhcs2016');
  assert.equal(tidyLink('https://rss.app/feeds/x.xml'), null);
  assert.equal(tidyLink('https://www.instagram.com/page/?hl=en'), 'https://www.instagram.com/page?hl=en');
  assert.equal(tidyLink('https://a.jo'), 'https://a.jo'); // not rewritten, keeps its checked history
  assert.equal(tidyLink('https://maps.example.com/place/Foo,+Bar'), 'https://maps.example.com/place/Foo,+Bar');
  assert.equal(tidyLink('not a link'), null);
});

test('cleanLinks: tidy, drop feeds, de-duplicate, keep order', () => {
  const row = 'https://www.facebook.com/Page/,Facebook,https://rss.app/feeds/x.xml,True,OK';
  assert.deepEqual(cleanLinks([row, 'https://www.facebook.com/Page', 'https://rss.app/feeds/y.xml', 'https://a.jo/x']),
    ['https://www.facebook.com/Page', 'https://a.jo/x']);
});

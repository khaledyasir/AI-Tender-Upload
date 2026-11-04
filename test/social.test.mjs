import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  socialPlatform, isLoginWall, classifyLoginOutcome, isPostUrl, pickPostLinks, captionFromOg,
  encryptJson, decryptJson, setCredentials, loadAccount, publicStatus, deleteAccount, socialKeyConfigured,
} from '../server/lib/social.mjs';

test('socialPlatform recognises Facebook and Instagram hosts only', () => {
  assert.equal(socialPlatform('https://www.facebook.com/groups/123/posts/456'), 'facebook');
  assert.equal(socialPlatform('https://m.facebook.com/story.php?story_fbid=1&id=2'), 'facebook');
  assert.equal(socialPlatform('https://fb.watch/abc'), 'facebook');
  assert.equal(socialPlatform('https://www.instagram.com/p/Cxyz/'), 'instagram');
  assert.equal(socialPlatform('https://example.com/facebook.com'), null);
  assert.equal(socialPlatform('https://notfacebook.com/x'), null);
  assert.equal(socialPlatform('not a url'), null);
});

test('isLoginWall: real wall vs popup over readable content', () => {
  assert.equal(isLoginWall({ url: 'https://www.facebook.com/login/?next=x' }), true);
  assert.equal(isLoginWall({ url: 'https://www.instagram.com/accounts/login/' }), true);
  assert.equal(isLoginWall({ url: 'https://www.facebook.com/x', bodyText: 'Log in to continue to Facebook' }), true);
  assert.equal(isLoginWall({ url: 'https://www.facebook.com/x', bodyText: 'تسجيل الدخول إلى فيسبوك' }), true);
  // a dismissible popup with the post still readable behind it is NOT a wall
  assert.equal(isLoginWall({ url: 'https://www.facebook.com/x/posts/1', bodyText: 'Log in to continue', hasPostContent: true }), false);
  // but a checkpoint URL always is
  assert.equal(isLoginWall({ url: 'https://www.facebook.com/checkpoint/1', hasPostContent: true }), true);
  assert.equal(isLoginWall({ url: 'https://www.facebook.com/x/posts/1', bodyText: 'Tender for supply of laptops', hasPostContent: true }), false);
});

test('classifyLoginOutcome', () => {
  assert.equal(classifyLoginOutcome({ platform: 'facebook', url: 'https://www.facebook.com/', text: 'Home', cookieNames: ['c_user', 'xs'] }), 'connected');
  assert.equal(classifyLoginOutcome({ platform: 'instagram', url: 'https://www.instagram.com/', text: '', cookieNames: ['sessionid'] }), 'connected');
  assert.equal(classifyLoginOutcome({ platform: 'facebook', url: 'https://www.facebook.com/checkpoint/?next', text: '', cookieNames: [] }), 'needs_verification');
  assert.equal(classifyLoginOutcome({ platform: 'facebook', url: 'https://www.facebook.com/two_step_verification/x', text: '', cookieNames: [] }), 'needs_verification');
  assert.equal(classifyLoginOutcome({ platform: 'facebook', url: 'https://www.facebook.com/login/', text: 'The password that you’ve entered is incorrect.', cookieNames: [] }), 'bad_credentials');
  assert.equal(classifyLoginOutcome({ platform: 'instagram', url: 'https://www.instagram.com/accounts/login/', text: 'Sorry, your password was incorrect.', cookieNames: [] }), 'bad_credentials');
  assert.equal(classifyLoginOutcome({ platform: 'facebook', url: 'https://www.facebook.com/login/', text: 'hello', cookieNames: [] }), 'error');
});

test('post links: shape detection, tracking stripped, deduped, platform-filtered', () => {
  assert.equal(isPostUrl('https://www.facebook.com/page/posts/123'), true);
  assert.equal(isPostUrl('https://www.instagram.com/p/Cxyz/'), true);
  assert.equal(isPostUrl('https://www.instagram.com/reel/Cabc/'), true);
  assert.equal(isPostUrl('https://www.facebook.com/page/about'), false);
  const links = pickPostLinks([
    'https://www.facebook.com/page/posts/123?__cft__[0]=x&__tn__=y',
    'https://www.facebook.com/page/posts/123?other=1',
    'https://www.facebook.com/page/about',
    'https://www.instagram.com/p/AAA/',
    'https://www.facebook.com/permalink.php?story_fbid=99&id=7&ref=x',
  ], 'facebook');
  assert.deepEqual(links, [
    'https://www.facebook.com/page/posts/123',
    'https://www.facebook.com/permalink.php?story_fbid=99&id=7',
  ]);
  assert.equal(pickPostLinks(Array.from({ length: 40 }, (_, i) => `https://www.facebook.com/p/posts/${i}`), 'facebook').length, 15);
});

test('captionFromOg strips the Instagram prefix', () => {
  assert.equal(captionFromOg('12 likes, 3 comments - acme on May 1, 2024: "Tender for paving works. Deadline 5/6."', 'instagram'), 'Tender for paving works. Deadline 5/6.');
  assert.equal(captionFromOg('Plain facebook text', 'facebook'), 'Plain facebook text');
  assert.equal(captionFromOg('', 'instagram'), '');
});

test('encrypt/decrypt round-trip, wrong key and tampering fail', () => {
  const key = Buffer.alloc(32, 7);
  const blob = encryptJson({ a: 1, pw: 'secret' }, key);
  assert.equal(blob.includes('secret'), false);
  assert.deepEqual(decryptJson(blob, key), { a: 1, pw: 'secret' });
  assert.throws(() => decryptJson(blob, Buffer.alloc(32, 8)));
  const raw = Buffer.from(blob, 'base64');
  raw[raw.length - 1] ^= 1;
  assert.throws(() => decryptJson(raw.toString('base64'), key));
});

test('account store: encrypted at rest, password never in the public status', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'social-'));
  const prev = { dir: process.env.SOCIAL_DIR, key: process.env.SOCIAL_SESSION_KEY };
  try {
    process.env.SOCIAL_DIR = dir;
    delete process.env.SOCIAL_SESSION_KEY;
    assert.equal(socialKeyConfigured(), false);
    assert.throws(() => setCredentials('facebook', 'me@x.com', 'pw'), /not set up yet/);

    process.env.SOCIAL_SESSION_KEY = 'ab'.repeat(32);
    assert.equal(socialKeyConfigured(), true);
    setCredentials('facebook', ' me@x.com ', 'hunter2');
    assert.equal(fs.readFileSync(path.join(dir, 'facebook.enc'), 'utf8').includes('hunter2'), false);
    assert.equal(loadAccount('facebook').password, 'hunter2');
    assert.equal(loadAccount('facebook').username, 'me@x.com');

    const st = publicStatus();
    assert.equal(st.platforms.facebook.configured, true);
    assert.equal(st.platforms.facebook.username, 'me@x.com');
    assert.equal(JSON.stringify(st).includes('hunter2'), false);
    assert.equal(st.platforms.instagram.status, 'none');

    assert.throws(() => setCredentials('myspace', 'a', 'b'), /not supported/);
    assert.throws(() => setCredentials('facebook', '', 'b'), /enter both/);
    deleteAccount('facebook');
    assert.equal(loadAccount('facebook'), null);
  } finally {
    for (const [k, v] of [['SOCIAL_DIR', prev.dir], ['SOCIAL_SESSION_KEY', prev.key]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

import { mapPool, socialLimits } from '../server/lib/social.mjs';
import { windowCheck } from '../server/extract-url.mjs';

test('mapPool: bounded concurrency, ordered results, errors returned not thrown', async () => {
  let inFlight = 0, peak = 0;
  const out = await mapPool([1, 2, 3, 4, 5, 6], 3, async (n) => {
    inFlight++; peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 15));
    inFlight--;
    if (n === 4) throw new Error('boom');
    return n * 10;
  });
  assert.equal(peak, 3);
  assert.deepEqual(out.map((r) => (r.ok ? r.value : 'ERR')), [10, 20, 30, 'ERR', 50, 60]);
  assert.equal(out[3].error.message, 'boom');
  assert.deepEqual(await mapPool([], 3, async () => 1), []);
});

test('socialLimits: sensible defaults, env overrides clamped', () => {
  const keep = { p: process.env.SOCIAL_MAX_POSTS, s: process.env.SOCIAL_MAX_SECONDS, c: process.env.SOCIAL_CONCURRENCY };
  try {
    delete process.env.SOCIAL_MAX_POSTS; delete process.env.SOCIAL_MAX_SECONDS; delete process.env.SOCIAL_CONCURRENCY;
    assert.deepEqual(socialLimits(), { maxPosts: 8, maxSeconds: 50, concurrency: 3 });
    process.env.SOCIAL_MAX_POSTS = '9999'; process.env.SOCIAL_MAX_SECONDS = '1'; process.env.SOCIAL_CONCURRENCY = 'abc';
    assert.deepEqual(socialLimits(), { maxPosts: 30, maxSeconds: 10, concurrency: 3 });
  } finally {
    for (const [k, v] of [['SOCIAL_MAX_POSTS', keep.p], ['SOCIAL_MAX_SECONDS', keep.s], ['SOCIAL_CONCURRENCY', keep.c]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test('windowCheck: only posts KNOWN to be outside the chosen dates are skipped', () => {
  const outside = windowCheck('2026-10-14', '2026-10-15');
  assert.equal(outside('2026-10-13T23:59:00+03:00'), true);
  assert.equal(outside('2026-10-14T08:00:00'), false);
  assert.equal(outside('2026-10-15'), false);
  assert.equal(outside('2026-10-16T01:00:00'), true);
  assert.equal(outside(''), false); // no date visible → keep it and let the model decide
  assert.equal(windowCheck('', '')('2020-01-01'), false);
  assert.equal(windowCheck('2026-10-14', '')('2026-12-01'), false);
});

import { collectSocial } from '../server/lib/social.mjs';

// A fake browser: a profile page listing posts, each post page taking `ms` to "load".
function fakeBrowser({ posts, ms = 40 }) {
  const state = { open: 0, peak: 0, visited: [] };
  const profileHrefs = posts.map((p) => p.url);
  const makePage = () => {
    let cur = '';
    return {
      url: () => cur,
      goto: async (u) => { cur = u; if (posts.some((p) => p.url === u)) { state.open++; state.peak = Math.max(state.peak, state.open); state.visited.push(u); await new Promise((r) => setTimeout(r, ms)); state.open--; } },
      waitForTimeout: async () => {},
      mouse: { wheel: async () => {} },
      keyboard: { press: async () => {} },
      viewportSize: () => ({ width: 1366, height: 768 }),
      locator: () => ({ first: () => ({ click: async () => {} }) }),
      close: async () => {},
      evaluate: async () => {
        const post = posts.find((p) => p.url === cur);
        return post
          ? { title: 'post', ogDesc: '', ogImage: '', msg: post.caption, articleText: post.caption, bodyText: post.caption, imgs: [], time: post.time || '', hrefs: [] }
          : { title: 'page', ogDesc: '', ogImage: '', msg: '', articleText: 'feed', bodyText: 'feed '.repeat(40), imgs: [], time: '', hrefs: profileHrefs };
      },
    };
  };
  return { state, newContext: async () => ({ newPage: async () => makePage(), close: async () => {} }) };
}
const mkPosts = (n, over = (i) => ({})) => Array.from({ length: n }, (_, i) => ({
  url: `https://www.facebook.com/acme/posts/${1000 + i}`,
  caption: `Tender announcement number ${i}: supply of equipment, deadline soon, contact the procurement office`,
  time: '2026-10-15T08:00:00',
  ...over(i),
}));

test('collectSocial reads a page in parallel, within the post cap, and sends each caption to Claude once', async () => {
  const posts = mkPosts(20);
  const b = fakeBrowser({ posts, ms: 60 });
  const asked = [];
  const t0 = Date.now();
  const out = await collectSocial('https://www.facebook.com/acme', 'facebook', {
    newContext: b.newContext,
    llmExtract: async (text, url) => { asked.push(url); return [{ tndrNameEn: 'T', tndrNameAr: 'ع', countryOfOrigin: 'JO', confidence: 80, rowKind: 'procurement_notice', kindConfidence: 90 }]; },
    imageBlocks: async () => [],
    limits: { maxPosts: 12, concurrency: 3, maxSeconds: 20, pageGapMs: 0, postGapMs: 0 },
  });
  assert.equal(out.errors.length, 0);
  assert.equal(b.state.visited.length, 12, 'only the newest 12 posts are opened');
  assert.equal(b.state.peak, 3, 'three at a time');
  assert.equal(asked.length, 12);
  assert.equal(out.rows.length, 12);
  assert.ok(out.rows.every((r) => r.sourceUrl.includes('/posts/')), 'each row points at its own post');
  assert.ok(Date.now() - t0 < 12 * 60, 'faster than reading them one by one');
  assert.equal(out.note, undefined);
});

test('collectSocial skips posts outside the chosen dates BEFORE calling Claude', async () => {
  const posts = mkPosts(6, (i) => ({ time: i % 2 ? '2026-09-01T10:00:00' : '2026-10-15T10:00:00' }));
  const b = fakeBrowser({ posts });
  let calls = 0;
  const out = await collectSocial('https://www.facebook.com/acme', 'facebook', {
    newContext: b.newContext,
    llmExtract: async () => { calls++; return [{ tndrNameEn: 'T', tndrNameAr: 'ع', countryOfOrigin: 'JO', confidence: 80, rowKind: 'procurement_notice', kindConfidence: 90 }]; },
    imageBlocks: async () => [],
    outsideWindow: (t) => t < '2026-10-14',
    limits: { maxPosts: 10, concurrency: 3, maxSeconds: 20, pageGapMs: 0, postGapMs: 0 },
  });
  assert.equal(calls, 3, 'the 3 old posts never reached Claude');
  assert.equal(out.rows.length, 3);
  assert.deepEqual(out.stats, { posts: 6, outside: 3, older: 0, notOpened: 0 });
});

test('collectSocial stops at the time budget and returns what it has, with a note', async () => {
  const posts = mkPosts(12);
  const b = fakeBrowser({ posts, ms: 200 });
  const out = await collectSocial('https://www.facebook.com/acme', 'facebook', {
    newContext: b.newContext,
    llmExtract: async () => [{ tndrNameEn: 'T', tndrNameAr: 'ع', countryOfOrigin: 'JO', confidence: 80, rowKind: 'procurement_notice', kindConfidence: 90 }],
    imageBlocks: async () => [],
    limits: { maxPosts: 12, concurrency: 2, maxSeconds: 0.5, pageGapMs: 0, postGapMs: 0 },
  });
  assert.ok(out.rows.length > 0 && out.rows.length < 12, `got ${out.rows.length} rows`);
  assert.match(out.note, /before the .*limit/);
});

test('collectSocial stops starting new posts once the request is cancelled', async () => {
  const posts = mkPosts(10);
  const b = fakeBrowser({ posts, ms: 100 });
  let cancelled = false;
  setTimeout(() => { cancelled = true; }, 150);
  const out = await collectSocial('https://www.facebook.com/acme', 'facebook', {
    newContext: b.newContext,
    llmExtract: async () => [],
    imageBlocks: async () => [],
    cancelled: () => cancelled,
    limits: { maxPosts: 10, concurrency: 1, maxSeconds: 20, pageGapMs: 0, postGapMs: 0 },
  });
  assert.ok(b.state.visited.length < 10, `opened ${b.state.visited.length} posts`);
  assert.equal(out.errors.length, 0);
});

import { postAgeDays, latestPostDay, pickPostAnchors } from '../server/lib/social.mjs';
import { beforeWindowCheck } from '../server/extract-url.mjs';

test('postAgeDays reads the age a feed shows next to a post (English and Arabic)', () => {
  const now = new Date(2026, 9, 15, 12, 0, 0); // 15 Oct 2026
  const age = (t) => postAgeDays(t, now);
  assert.equal(age('Just now'), 0);
  assert.equal(age('5m'), 0);
  assert.equal(age('2 hrs'), 0);
  assert.equal(age('Yesterday at 3:15 PM'), 1);
  assert.equal(age('3d'), 3);
  assert.equal(age('3 days ago'), 3);
  assert.equal(age('2w'), 14);
  assert.equal(age('1 month ago'), 30);
  assert.equal(age('2y'), 730);
  assert.equal(age('أمس'), 1);
  assert.equal(age('منذ ٣ أيام'), 3);
  assert.equal(age('منذ ساعتين'), 0);
  assert.equal(age('October 12'), 3);
  assert.equal(age('12 October 2025'), 368);
  assert.equal(age('December 3'), 316); // a future month this year means last year
  // not an age: captions, empty, unrelated
  assert.equal(age(''), null);
  assert.equal(age('Tender for the supply of 3 days of catering services, see the attached documents'), null);
  assert.equal(age('See more'), null);
});

test('latestPostDay: the newest day a post of that age could have been published', () => {
  const now = new Date(2026, 9, 15, 12, 0, 0);
  assert.equal(latestPostDay(0, now), '2026-10-15');
  assert.equal(latestPostDay(3, now), '2026-10-12');
  assert.equal(latestPostDay(20, now), '2026-09-25');
  // "3d old" with a start date of 13 Oct is clearly before it; "2h old" is not
  const before = beforeWindowCheck('2026-10-13');
  assert.equal(before(latestPostDay(3, now)), true);
  assert.equal(before(latestPostDay(0, now)), false);
  assert.equal(before(latestPostDay(2, now)), false); // 13 Oct itself is in range
  assert.equal(beforeWindowCheck('')(latestPostDay(400, now)), false);
  assert.equal(before(''), false);
});

test('pickPostAnchors keeps the timestamp text for each distinct post', () => {
  const out = pickPostAnchors([
    { href: 'https://www.facebook.com/acme/posts/111?__cft__=x', text: 'Tender for a lot of things, read the long caption here' },
    { href: 'https://www.facebook.com/acme/posts/111?other=1', text: '3d' },
    { href: 'https://www.facebook.com/acme/about', text: 'About' },
    { href: 'https://www.facebook.com/acme/posts/222', text: '' },
    { href: 'https://www.instagram.com/p/AAA/', text: '1d' },
  ], 'facebook');
  assert.deepEqual(out, [
    { href: 'https://www.facebook.com/acme/posts/111', text: '3d' },
    { href: 'https://www.facebook.com/acme/posts/222', text: '' },
  ]);
});

// a profile page whose feed shows an age beside every post link
function ageFeedBrowser(items, ms = 20) {
  const state = { visited: [] };
  const makePage = () => {
    let cur = '';
    return {
      url: () => cur,
      goto: async (u) => { cur = u; if (items.some((i) => i.url === u)) { state.visited.push(u); await new Promise((r) => setTimeout(r, ms)); } },
      waitForTimeout: async () => {}, mouse: { wheel: async () => {} }, keyboard: { press: async () => {} },
      viewportSize: () => ({ width: 1366, height: 768 }), locator: () => ({ first: () => ({ click: async () => {} }) }), close: async () => {},
      evaluate: async () => {
        const it = items.find((i) => i.url === cur);
        return it
          ? { title: 'post', ogDesc: '', ogImage: '', msg: it.caption, articleText: it.caption, bodyText: it.caption, imgs: [], time: it.time || '', hrefs: [], anchors: [] }
          : { title: 'page', ogDesc: '', ogImage: '', msg: '', articleText: 'feed', bodyText: 'feed '.repeat(40), imgs: [], time: '', hrefs: [], anchors: items.map((i) => ({ href: i.url, text: i.age })) };
      },
    };
  };
  return { state, newContext: async () => ({ newPage: async () => makePage(), close: async () => {} }) };
}
const captionOf = (i) => `Tender announcement number ${i}: supply of equipment, deadline soon, contact the procurement office`;
const oneRow = [{ tndrNameEn: 'T', tndrNameAr: 'ع', countryOfOrigin: 'JO', confidence: 80, rowKind: 'procurement_notice', kindConfidence: 90 }];
const feedLimits = { maxPosts: 10, concurrency: 1, maxSeconds: 20, pageGapMs: 0, postGapMs: 0 };
const daysAgo = (d) => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate() - d).toLocaleDateString('sv-SE'); };

test('collectSocial does not even open posts the feed says are older than the start date', async () => {
  const since = daysAgo(1); // yesterday onward
  const items = [
    { url: 'https://www.facebook.com/a/posts/1', age: '2h', caption: captionOf(1), time: daysAgo(0) },
    { url: 'https://www.facebook.com/a/posts/2', age: '5d', caption: captionOf(2), time: daysAgo(5) },
    { url: 'https://www.facebook.com/a/posts/3', age: 'Yesterday at 9:00 AM', caption: captionOf(3), time: daysAgo(1) },
    { url: 'https://www.facebook.com/a/posts/4', age: '2w', caption: captionOf(4), time: daysAgo(14) },
  ];
  const b = ageFeedBrowser(items);
  let calls = 0;
  const out = await collectSocial('https://www.facebook.com/a', 'facebook', {
    newContext: b.newContext,
    llmExtract: async () => { calls++; return oneRow; },
    imageBlocks: async () => [],
    beforeWindow: beforeWindowCheck(since),
    outsideWindow: windowCheck(since, ''),
    limits: feedLimits,
  });
  assert.deepEqual(b.state.visited, ['https://www.facebook.com/a/posts/1', 'https://www.facebook.com/a/posts/3'], 'the 5d and 2w posts were never opened');
  assert.equal(calls, 2);
  assert.equal(out.rows.length, 2);
  assert.deepEqual(out.stats, { posts: 2, outside: 0, older: 2, notOpened: 2 });
});

test('collectSocial stops opening posts once the feed has gone past the start date (ages unknown, e.g. Instagram)', async () => {
  const items = [
    { url: 'https://www.facebook.com/a/posts/10', age: '', caption: captionOf(10), time: daysAgo(0) },
    { url: 'https://www.facebook.com/a/posts/11', age: '', caption: captionOf(11), time: daysAgo(9) },
    { url: 'https://www.facebook.com/a/posts/12', age: '', caption: captionOf(12), time: daysAgo(10) },
    ...Array.from({ length: 5 }, (_, k) => ({ url: `https://www.facebook.com/a/posts/${20 + k}`, age: '', caption: captionOf(20 + k), time: daysAgo(30 + k) })),
  ];
  const b = ageFeedBrowser(items);
  const out = await collectSocial('https://www.facebook.com/a', 'facebook', {
    newContext: b.newContext, llmExtract: async () => oneRow, imageBlocks: async () => [],
    beforeWindow: beforeWindowCheck(daysAgo(2)), outsideWindow: windowCheck(daysAgo(2), ''), limits: feedLimits,
  });
  // 1 in-window post, then 2 older ones (the feed has passed the start date) → the other 5 are never opened
  assert.equal(b.state.visited.length, 3);
  assert.equal(out.rows.length, 1);
  assert.equal(out.stats.notOpened, 5);
});

test('a single old pinned post at the top does not stop the page being read', async () => {
  const items = [
    { url: 'https://www.facebook.com/a/posts/30', age: '', caption: captionOf(30), time: daysAgo(400) }, // pinned, old
    { url: 'https://www.facebook.com/a/posts/31', age: '', caption: captionOf(31), time: daysAgo(0) },
    { url: 'https://www.facebook.com/a/posts/32', age: '', caption: captionOf(32), time: daysAgo(0) },
  ];
  const b = ageFeedBrowser(items);
  const out = await collectSocial('https://www.facebook.com/a', 'facebook', {
    newContext: b.newContext, llmExtract: async () => oneRow, imageBlocks: async () => [],
    beforeWindow: beforeWindowCheck(daysAgo(1)), outsideWindow: windowCheck(daysAgo(1), ''), limits: feedLimits,
  });
  assert.equal(out.rows.length, 2);
  assert.equal(b.state.visited.length, 3);
});


test('isLoginWall: "checkpoint" in a link\'s query string is not a wall, in the path it is', () => {
  assert.equal(isLoginWall({ url: 'https://www.facebook.com/page/?checkpoint_src=any', hasPostContent: true }), false);
  assert.equal(isLoginWall({ url: 'https://www.facebook.com/checkpoint/123/' }), true);
});

test('headerDate: only a short timestamp line in the header counts, never a date inside a caption', async () => {
  const { headerDate } = await import('../server/lib/social.mjs');
  const now = new Date(2026, 10, 2); // 2 Nov 2026
  assert.equal(headerDate('Amman Arab University\nVerified account\nYesterday at 10:45 AM · 🌐\nتعلن جامعة عمان العربية عن رغبتها بطرح عطاء رقم (3-2027/2026) والمتعلق بشراء أجهزة', now), '2026-11-01');
  assert.equal(headerDate('Page\nToday at 9:05 PM\nlong caption '.padEnd(90, 'x'), now), '2026-11-02');
  assert.equal(headerDate('Page\nOctober 12 at 3:15 PM', now), '2026-10-12');
  assert.equal(headerDate('Page\nOctober 12, 2025 at 3:15 PM', now), '2025-10-12');
  // a date inside the caption, or after the first long line, is not the post's date
  assert.equal(headerDate('Page\nThe workshop is held yesterday at 10:45 AM in the main hall of the university campus today', now), '');
  assert.equal(headerDate('Page\n' + 'x'.repeat(80) + '\nYesterday at 10:45 AM', now), '');
  assert.equal(headerDate('', now), '');
  // decoy letters (each followed by U+034F) are ignored
  assert.equal(headerDate('Page p͏ r͏ o͏\nYesterday at 10:45 AM', now), '2026-11-01');
});

test('headerDate: Arabic and relative header lines (the forms seen on petra.water)', async () => {
  const { headerDate } = await import('../server/lib/social.mjs');
  const now = new Date(2026, 10, 4); // 4 Nov 2026
  assert.equal(headerDate('مياه البترا\nالإثنين، 2 نوفمبر 2026 الساعة 5:13 م\nتعلن', now), '2026-11-02');
  assert.equal(headerDate('مياه البترا\n24 أكتوبر الساعة 8:05 ص', now), '2026-10-24');
  assert.equal(headerDate('مياه البترا\n3 يونيو 2025', now), '2025-06-03');
  assert.equal(headerDate('مياه البترا\nمنذ ٤ ساعات', now), '2026-11-04');
  assert.equal(headerDate('مياه البترا\nمنذ 3 أيام', now), '2026-11-01');
  assert.equal(headerDate('Page\n4 hours ago', now), '2026-11-04');
  assert.equal(headerDate('Page\n3 days ago', now), '2026-11-01');
  // a page name or title line is not a date
  assert.equal(headerDate('عقد ادارة مياه محافظة معان\nVerified', now), '');
  assert.equal(headerDate('3 مشاريع جديدة', now), '');
});

test('isFeedShaped: Facebook home-feed text is recognised, a real caption is not', async () => {
  const { isFeedShaped } = await import('../server/lib/social.mjs');
  assert.equal(isFeedShaped('Home Create a post Create story Share a photo, video or write something Feed posts'), true);
  assert.equal(isFeedShaped('Create a post'), true);
  assert.equal(isFeedShaped('تعلن جامعة عمان العربية عن رغبتها بطرح عطاء'), false);
  assert.equal(isFeedShaped(''), false);
});

test('seenPosts: remembers "no tender" for the same text only, survives a restart, ignores a broken file', async () => {
  const { seenPosts } = await import('../server/lib/social.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seen-'));
  const file = path.join(dir, 'seen.json');
  const a = seenPosts(file);
  const cap = 'نص المنشور الأول عن ورشة تدريبية '.repeat(5);
  assert.equal(a.textNone('u1', cap), false);
  a.markTextNone('u1', cap);
  assert.equal(a.textNone('u1', cap), true);
  assert.equal(a.picsDone('u1', cap), false);
  assert.equal(a.textNone('u1', 'a different text '.repeat(10)), false); // edited post: read again
  assert.equal(a.textNone('u2', cap), false); // another post
  a.markPicsDone('u1', cap);
  assert.equal(a.picsDone('u1', cap) && a.textNone('u1', cap), true); // marking pictures keeps the text mark
  a.save();
  assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).u1);
  const broken = path.join(dir, 'broken.json');
  fs.writeFileSync(broken, '{not json');
  assert.equal(seenPosts(broken).textNone('u1', cap), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('memory of posts: only a COMPLETE empty answer is "no tender"; a hiccup is read again', async () => {
  const { textRows, seenPosts } = await import('../server/lib/social.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seen-'));
  const seen = seenPosts(path.join(dir, 's.json'));
  const mk = (ok) => { const a = []; Object.defineProperty(a, 'confirmed', { value: ok }); return a; };
  const read = { caption: 'نص منشور عن ورشة تدريبية في الجامعة '.repeat(3), images: [], time: '' };
  let calls = 0;
  const deps = (ok) => ({ seen, llmExtract: async () => { calls++; return mk(ok); } });
  await textRows({ permalink: 'p1', read }, deps(false)); // no valid answer (cut off / malformed): empty but NOT confirmed
  await textRows({ permalink: 'p1', read }, deps(false));
  assert.equal(calls, 2, 'a hiccup must be asked again, never remembered');
  await textRows({ permalink: 'p1', read }, deps(true)); // a complete, empty answer
  await textRows({ permalink: 'p1', read }, deps(true));
  assert.equal(calls, 3, 'a confirmed "no tender" is remembered: the model is not asked a 4th time');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('memory of posts: pictures count as read only when all were fetched and every answer was complete', async () => {
  const { imageRows, seenPosts } = await import('../server/lib/social.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seen-'));
  const seen = seenPosts(path.join(dir, 's.json'));
  const ok = () => { const a = []; Object.defineProperty(a, 'confirmed', { value: true }); return a; };
  const read = { caption: 'نص', images: [{ src: 'https://cdn.example/v/a_1.jpg?sig=ONE' }], time: '' };
  const blocks = (failed) => Object.assign([{ block: {}, src: read.images[0].src }], { failed });
  await imageRows({ permalink: 'p', read }, { seen, imageBlocks: async () => blocks(1), llmExtract: async () => ok() });
  assert.equal(seen.picsDone('p', read.caption, 'k'), false, 'a failed download is not "pictures read"');
  await imageRows({ permalink: 'p', read }, { seen, imageBlocks: async () => blocks(0), llmExtract: async () => [] });
  assert.equal(seen.picsDone('p', read.caption, '/v/a_1.jpg'), false, 'an unconfirmed answer is not "pictures read"');
  await imageRows({ permalink: 'p', read }, { seen, imageBlocks: async () => blocks(0), llmExtract: async () => ok() });
  assert.equal(seen.picsDone('p', read.caption, '/v/a_1.jpg'), true, 'the same picture under a new signed address is still the same picture');
  assert.equal(seen.picsDone('p', read.caption, '/v/other.jpg'), false, 'a different picture is read again');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('collectSocial: posts that all land on the Facebook login page are an error, never "no tender"', async () => {
  const posts = mkPosts(8);
  const b = fakeBrowser({ posts });
  const asked = [];
  const newContext = async () => ({
    close: async () => {},
    newPage: async () => {
      let cur = '';
      return {
        url: () => cur,
        goto: async (u) => { cur = posts.some((p) => p.url === u) ? `https://www.facebook.com/login/?next=${encodeURIComponent(u)}` : u; },
        waitForTimeout: async () => {}, close: async () => {},
        mouse: { wheel: async () => {} }, keyboard: { press: async () => {} },
        viewportSize: () => ({ width: 1366, height: 768 }),
        locator: () => ({ first: () => ({ click: async () => {} }) }),
        evaluate: async () => cur.includes('/login/')
          ? { title: 'Log in to Facebook', ogDesc: '', ogImage: '', msg: '', articleText: '', bodyText: 'Log in to Facebook', imgs: [{ src: 'https://static.xx.fbcdn.net/x.webp', w: 400, h: 300, alt: '' }], time: '', hrefs: [] }
          : { title: 'page', ogDesc: '', ogImage: '', msg: '', articleText: 'feed', bodyText: 'feed '.repeat(40), imgs: [], time: '', hrefs: posts.map((p) => p.url) },
      };
    },
  });
  const out = await collectSocial('https://www.facebook.com/acme', 'facebook', {
    newContext,
    llmExtract: async (t, u) => { asked.push(u); return []; },
    imageBlocks: async () => [{ block: {}, src: 'x' }],
    limits: { maxPosts: 8, concurrency: 3, maxSeconds: 20, pageGapMs: 0, postGapMs: 0 },
  });
  assert.equal(out.rows.length, 0);
  assert.equal(out.errors.length, 1, 'reported as a problem with the sign-in');
  assert.match(out.errors[0].error, /Facebook/);
  assert.equal(asked.length, 0, 'the login page was never sent to the model');
});

test('security-alert and notification links are never posts, real photo links still are', () => {
  assert.equal(isPostUrl('https://www.facebook.com/login_alerts/start/?fbid=122103414771513807'), false);
  assert.equal(isPostUrl('https://www.facebook.com/notifications/?fbid=5'), false);
  assert.equal(isPostUrl('https://www.facebook.com/photo/?fbid=1667102625460814'), true);
  assert.equal(isPostUrl('https://www.facebook.com/photo?fbid=1667102625460814'), true);
  assert.equal(isPostUrl('https://www.facebook.com/permalink.php?story_fbid=99&id=7'), true);
  assert.deepEqual(pickPostLinks(['https://www.facebook.com/login_alerts/start/?fbid=122103414771513807', 'https://www.facebook.com/photo/?fbid=5'], 'facebook'), ['https://www.facebook.com/photo/?fbid=5']);
});

test('a post read to the end with nothing in it is not opened again on the next run; a hiccup is', async () => {
  const { seenPosts } = await import('../server/lib/social.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seen-'));
  const seen = seenPosts(path.join(dir, 's.json'));
  const empty = (ok) => { const a = []; Object.defineProperty(a, 'confirmed', { value: ok }); return a; };
  const run = async (ok) => {
    const b = fakeBrowser({ posts: mkPosts(4) });
    await collectSocial('https://www.facebook.com/acme', 'facebook', {
      newContext: b.newContext, seen, llmExtract: async () => empty(ok), imageBlocks: async () => [],
      limits: { maxPosts: 10, concurrency: 2, maxSeconds: 20, pageGapMs: 0, postGapMs: 0 },
    });
    return b.state.visited.length;
  };
  assert.equal(await run(false), 4); // answers were not complete: nothing is remembered
  assert.equal(await run(false), 4, 'opened again, because nothing was confirmed');
  assert.equal(await run(true), 4); // complete empty answers: remembered now
  assert.equal(await run(true), 0, 'all four were read to the end, so none is opened again');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('textRows: a row titled with the page name is dropped, a real tender from the same post is kept', async () => {
  const { textRows } = await import('../server/lib/social.mjs');
  const read = { pageName: 'عقد ادارة مياه محافظة معان', caption: 'x'.repeat(60), images: [], time: '' };
  const deps = { llmExtract: async () => Object.assign([{ tndrNameAr: 'عقد ادارة مياه محافظة معان' }, { tndrNameAr: 'عطاء شراء مضخات' }], { confirmed: true }) };
  const { rows } = await textRows({ permalink: 'https://www.facebook.com/p/posts/1', read }, deps);
  assert.deepEqual(rows.map((r) => r.d.tndrNameAr), ['عطاء شراء مضخات']);
});

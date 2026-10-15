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
    assert.throws(() => setCredentials('facebook', 'me@x.com', 'pw'), /SOCIAL_SESSION_KEY/);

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

    assert.throws(() => setCredentials('myspace', 'a', 'b'), /unknown platform/);
    assert.throws(() => setCredentials('facebook', '', 'b'), /required/);
    deleteAccount('facebook');
    assert.equal(loadAccount('facebook'), null);
  } finally {
    for (const [k, v] of [['SOCIAL_DIR', prev.dir], ['SOCIAL_SESSION_KEY', prev.key]]) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

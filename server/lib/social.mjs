// Facebook / Instagram sources: link recognition, login-wall detection and dismissal,
// encrypted account + session storage, automatic login, and post collection.
//
// The Playwright context, Claude call and file downloader are INJECTED (`deps`) by
// extract-url.mjs so this module has no import cycle with it. Everything that does not
// touch a browser is a pure, exported function so it can be unit-tested.
//
// Security: credentials + cookies live in ./.social/<platform>.enc (NOT under data/, which
// the API serves statically), AES-256-GCM with SOCIAL_SESSION_KEY. Passwords are never
// returned by any API and never logged.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const PLATFORMS = {
  facebook: { name: 'Facebook', sessionCookie: 'c_user', loginUrl: 'https://www.facebook.com/login/' },
  instagram: { name: 'Instagram', sessionCookie: 'sessionid', loginUrl: 'https://www.instagram.com/accounts/login/' },
};
const HOSTS = {
  facebook: /(^|\.)(facebook\.com|fb\.com|fb\.watch|fb\.me)$/i,
  instagram: /(^|\.)(instagram\.com|instagr\.am)$/i,
};
const COOLDOWN_MS = 6 * 3600_000; // after a failed login, don't try again for this long
const MAX_POSTS = 15;

/** 'facebook' | 'instagram' | null */
export function socialPlatform(url) {
  let host;
  try { host = new URL(url).hostname; } catch { return null; }
  return Object.keys(HOSTS).find((p) => HOSTS[p].test(host)) || null;
}

// ── login-wall detection ────────────────────────────────────────────────────────────────
const WALL_URL_RE = /(\/login\/?(\?|$|\.php)|\/login\.php|\/accounts\/login|checkpoint|\/two_factor|\/challenge\/)/i;
const WALL_TEXT_RE = /(log in to (continue|see|view|facebook)|log into facebook|you must log in|see more on facebook|sign up to see|login to see|log in or sign up|سجّ?ل الدخول|تسجيل الدخول|إنشاء حساب جديد|انضم إلى فيسبوك|see photos and videos from)/i;

/** True when the page is a login wall rather than readable post content. */
export function isLoginWall({ url = '', title = '', bodyText = '', hasPostContent = false }) {
  if (WALL_URL_RE.test(url)) return true;
  if (hasPostContent) return false;
  return WALL_TEXT_RE.test(title) || WALL_TEXT_RE.test(bodyText.slice(0, 1500));
}

const CHALLENGE_RE = /(checkpoint|two_step|two_factor|\/challenge\/|auth_platform|confirm it.?s you|security code|verification code|suspicious|رمز الأمان|رمز التحقق|تأكيد هويتك|نشاط مشبوه)/i;
const BAD_PASSWORD_RE = /(password (that )?you.?ve entered is incorrect|incorrect password|wrong password|your password was incorrect|كلمة المرور (التي أدخلتها )?(غير صحيحة|خاطئة)|invalid username or password|isn.?t connected to an account)/i;

/** What happened after submitting the login form → 'connected' | 'needs_verification' | 'bad_credentials' | 'error'. */
export function classifyLoginOutcome({ url = '', text = '', cookieNames = [], platform }) {
  const need = PLATFORMS[platform]?.sessionCookie;
  if (CHALLENGE_RE.test(url) || CHALLENGE_RE.test(text.slice(0, 2500))) return 'needs_verification';
  if (need && cookieNames.includes(need)) return 'connected';
  if (BAD_PASSWORD_RE.test(text)) return 'bad_credentials';
  return 'error';
}

// ── post URLs ───────────────────────────────────────────────────────────────────────────
const POST_PATH_RE = /\/(posts|photos?|videos?|reels?|permalink|p|tv|share\/(p|v|r))\b|story\.php|[?&](fbid|story_fbid)=\d/i;
export const isPostUrl = (u) => POST_PATH_RE.test(u);

/** Post permalinks from a profile/page's anchors: same platform, post-shaped, tracking stripped, deduped. */
export function pickPostLinks(hrefs, platform, limit = MAX_POSTS) {
  const out = new Set();
  for (const h of hrefs) {
    let u;
    try { u = new URL(h); } catch { continue; }
    if (socialPlatform(u.href) !== platform || !isPostUrl(u.href)) continue;
    const keep = ['fbid', 'story_fbid', 'id', 'v'];
    for (const k of [...u.searchParams.keys()]) if (!keep.includes(k)) u.searchParams.delete(k);
    u.hash = '';
    out.add(u.href.replace(/\/$/, ''));
    if (out.size >= limit) break;
  }
  return [...out];
}

/** Instagram's og:description is `12 likes, 3 comments - user on May 1, 2024: "caption"`; keep just the caption. */
export function captionFromOg(desc, platform) {
  if (!desc) return '';
  if (platform === 'instagram') {
    const m = desc.match(/^[^:]{0,200}?:\s*["“]?([\s\S]*?)["”]?\.?\s*$/);
    return (m ? m[1] : desc).trim();
  }
  return desc.trim();
}

// ── encrypted account store ─────────────────────────────────────────────────────────────
const DIR = () => process.env.SOCIAL_DIR || path.join(process.cwd(), '.social');
const keyBuf = () => {
  const k = process.env.SOCIAL_SESSION_KEY || '';
  return /^[0-9a-f]{64}$/i.test(k) ? Buffer.from(k, 'hex') : null;
};
export const socialKeyConfigured = () => !!keyBuf();

export function encryptJson(obj, key) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
export function decryptJson(b64, key) {
  const raw = Buffer.from(b64, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  d.setAuthTag(raw.subarray(12, 28));
  return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8'));
}

const fileFor = (platform) => path.join(DIR(), `${platform}.enc`);

export function loadAccount(platform) {
  const key = keyBuf();
  if (!key || !PLATFORMS[platform]) return null;
  try { return decryptJson(fs.readFileSync(fileFor(platform), 'utf8'), key); } catch { return null; }
}
function saveAccount(platform, acct) {
  const key = keyBuf();
  if (!key) throw new Error('SOCIAL_SESSION_KEY is not set in .env — saved accounts are disabled');
  fs.mkdirSync(DIR(), { recursive: true });
  fs.writeFileSync(fileFor(platform), encryptJson(acct, key), { mode: 0o600 });
}
export function setCredentials(platform, username, password) {
  if (!PLATFORMS[platform]) throw new Error('unknown platform');
  if (!username?.trim() || !password) throw new Error('username and password are required');
  saveAccount(platform, { username: username.trim(), password, storageState: null, status: 'unknown', lastLoginAt: '', lastError: '', failedAt: 0 });
}
export function deleteAccount(platform) {
  try { fs.unlinkSync(fileFor(platform)); } catch { /* already gone */ }
}
/** Safe-to-send view of every platform's account — never includes the password or cookies. */
export function publicStatus() {
  const out = { keyConfigured: socialKeyConfigured(), platforms: {} };
  for (const p of Object.keys(PLATFORMS)) {
    const a = loadAccount(p);
    out.platforms[p] = {
      name: PLATFORMS[p].name,
      configured: !!a,
      username: a?.username || '',
      status: a ? (a.status || 'unknown') : 'none',
      lastLoginAt: a?.lastLoginAt || '',
      lastError: a?.lastError || '',
    };
  }
  return out;
}
const patchAccount = (platform, patch) => {
  const a = loadAccount(platform);
  if (a) saveAccount(platform, { ...a, ...patch });
};

// ── politeness: one social page at a time, with a gap, so the platforms don't flag us ──
let lastHit = 0;
let chain = Promise.resolve();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function throttled(fn, gapMs = 5000) {
  const run = chain.then(async () => {
    const wait = lastHit + gapMs - Date.now();
    if (wait > 0) await sleep(wait + Math.random() * 2000);
    try { return await fn(); } finally { lastHit = Date.now(); }
  });
  chain = run.catch(() => {});
  return run;
}

// ── browser helpers ─────────────────────────────────────────────────────────────────────
// Reads what we can use from the current page. Facebook/Instagram usually still serve og:* tags
// to a logged-out visitor for PUBLIC posts, so the caption survives even behind a popup.
async function readPage(page, platform) {
  const r = await page.evaluate(() => {
    const meta = (p) => document.querySelector(`meta[property="${p}"],meta[name="${p}"]`)?.getAttribute('content') || '';
    const art = document.querySelector('[role="article"], article');
    const msg = [...document.querySelectorAll('[data-ad-comet-preview="message"],[data-ad-preview="message"]')].map((e) => e.innerText).join('\n');
    const imgs = [...(art || document).querySelectorAll('img')]
      .map((i) => ({ src: i.currentSrc || i.src, w: i.naturalWidth, h: i.naturalHeight, alt: i.alt || '' }))
      .filter((i) => i.src && /^https?:/.test(i.src) && i.w >= 300 && i.h >= 200 && !/profile|avatar|صورة الملف/i.test(i.alt));
    return {
      title: document.title,
      ogDesc: meta('og:description'),
      ogImage: meta('og:image'),
      msg,
      articleText: (art?.innerText || '').trim().slice(0, 4000),
      bodyText: (document.body?.innerText || '').trim().slice(0, 4000),
      imgs,
      time: document.querySelector('time[datetime]')?.getAttribute('datetime') || meta('article:published_time') || '',
      hrefs: [...document.querySelectorAll('a[href]')].map((a) => a.href),
    };
  });
  const caption = (r.msg || captionFromOg(r.ogDesc, platform) || r.articleText || '').trim();
  const images = [...r.imgs];
  if (r.ogImage && !images.some((i) => i.src === r.ogImage)) images.push({ src: r.ogImage, w: 0, h: 0, alt: '' });
  const wallText = WALL_TEXT_RE.test(caption.slice(0, 300)); // a login page's og:description is generic marketing copy
  return { ...r, caption: wallText ? '' : caption, images, hasContent: !wallText && (caption.length >= 20 || images.length > 0) };
}

/** Escape → the dialog's close / "Not now" → a click on the empty backdrop at the side. */
export async function dismissLoginPopup(page, isReadable, log) {
  const tries = [
    async () => page.keyboard.press('Escape'),
    async () => {
      for (const sel of ['[aria-label="Close"]', '[aria-label="إغلاق"]', 'div[role="dialog"] [aria-label*="lose"]', 'text=/^(Not now|ليس الآن)$/i']) {
        await page.locator(sel).first().click({ timeout: 1200 }).catch(() => {});
      }
    },
    async () => {
      const vp = page.viewportSize() || { width: 1366, height: 768 };
      await page.mouse.click(6, Math.floor(vp.height / 2));
    },
  ];
  for (const [i, t] of tries.entries()) {
    await t().catch(() => {});
    await page.waitForTimeout(700);
    if (await isReadable()) { log?.('INFO', `login popup dismissed (step ${i + 1})`); return true; }
  }
  return false;
}

/** Log the saved account in and store the resulting session. Returns the new status. */
export async function ensureSession(platform, deps, { force = false } = {}) {
  const acct = loadAccount(platform);
  const { log } = deps;
  if (!acct) return 'none';
  if (!force && acct.failedAt && Date.now() - acct.failedAt < COOLDOWN_MS && acct.status !== 'connected') return acct.status;
  const cfg = PLATFORMS[platform];
  const ctx = await deps.newContext(cfg.loginUrl, null);
  try {
    const page = await ctx.newPage();
    await page.goto(cfg.loginUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(2500);
    // cookie-consent banners
    for (const sel of ['[data-cookiebanner="accept_button"]', 'text=/^(Allow all cookies|Accept all|Allow essential and optional cookies|السماح بكل ملفات تعريف الارتباط)$/i']) {
      await page.locator(sel).first().click({ timeout: 1500 }).catch(() => {});
    }
    const userSel = platform === 'facebook' ? 'input[name="email"]' : 'input[name="username"]';
    const passSel = platform === 'facebook' ? 'input[name="pass"]' : 'input[name="password"]';
    await page.fill(userSel, acct.username, { timeout: 8000 });
    await page.waitForTimeout(400 + Math.random() * 600);
    await page.fill(passSel, acct.password, { timeout: 8000 });
    await page.waitForTimeout(300 + Math.random() * 500);
    await page.keyboard.press('Enter');
    await page.waitForLoadState('domcontentloaded', { timeout: 20000 }).catch(() => {});
    await page.waitForTimeout(6000);
    const cookies = await ctx.cookies();
    const status = classifyLoginOutcome({
      url: page.url(),
      text: await page.evaluate(() => document.body?.innerText || '').catch(() => ''),
      cookieNames: cookies.map((c) => c.name),
      platform,
    });
    log?.(status === 'connected' ? 'INFO' : 'WARN', `${cfg.name} login → ${status}`);
    if (status === 'connected') {
      patchAccount(platform, { storageState: await ctx.storageState(), status, lastLoginAt: new Date().toISOString(), lastError: '', failedAt: 0 });
    } else {
      const msg = {
        needs_verification: `${cfg.name} asked for verification (checkpoint / 2FA / suspicious-login check). Complete it once in a normal browser with this account, then press Test login.`,
        bad_credentials: `${cfg.name} rejected the saved username or password.`,
        error: `${cfg.name} login did not complete (unknown page after submitting).`,
      }[status];
      patchAccount(platform, { storageState: null, status, lastError: msg, failedAt: Date.now() });
    }
    return status;
  } catch (err) {
    const msg = `${cfg.name} login failed: ${String(err?.message || err).split('\n')[0]}`;
    patchAccount(platform, { status: 'error', lastError: msg, failedAt: Date.now() });
    log?.('WARN', msg);
    return 'error';
  } finally {
    await ctx.close().catch(() => {});
  }
}

const wallError = (platform, status, hadAccount) => {
  const n = PLATFORMS[platform].name;
  if (!hadAccount) return `${n} requires login — add a ${n} account in Profile → Social accounts, or upload a screenshot of the post`;
  if (status === 'needs_verification') return `${n} needs manual verification (checkpoint / 2FA) — complete it in a normal browser, then press Test login in Social accounts`;
  if (status === 'bad_credentials') return `${n} rejected the saved password — update it in Social accounts`;
  return `${n} is still asking for login after signing in — the session may have been flagged; try Test login in Social accounts`;
};

/**
 * Collect post rows from a Facebook/Instagram link (one post, or a page/profile).
 * Returns { rows: [{ d, sourceUrl, docLinks, imgs }], errors: [{ url, error }] } — the shape
 * extract-url.mjs already post-processes (junk filter, dedupe, date window).
 * deps: { newContext(url, storageState), llmExtract(text, url), imageBlocks(images) -> [{block, src}], log }
 */
export async function collectSocial(url, platform, deps) {
  const { log } = deps;
  let acct = loadAccount(platform);
  let loggedInNow = false;
  for (;;) {
    const ctx = await deps.newContext(url, acct?.storageState || null);
    let wallStatus = null;
    try {
      const page = await ctx.newPage();
      await throttled(async () => {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(3000);
      });
      let read = await readPage(page, platform);
      const walled = () => isLoginWall({ url: page.url(), title: read.title, bodyText: read.bodyText, hasPostContent: read.hasContent });
      if (walled()) {
        log?.('INFO', 'login wall detected — trying to dismiss it');
        const ok = await dismissLoginPopup(page, async () => {
          read = await readPage(page, platform);
          return read.hasContent && !walled();
        }, log);
        if (!ok) wallStatus = 'wall';
      }
      if (!wallStatus) {
        const posts = [];
        if (isPostUrl(page.url()) || isPostUrl(url)) {
          posts.push({ permalink: page.url(), read });
        } else {
          for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, 2200); await page.waitForTimeout(1200 + Math.random() * 600); }
          read = await readPage(page, platform);
          const links = pickPostLinks(read.hrefs, platform);
          log?.('INFO', `profile/page → ${links.length} post link(s)`);
          if (!links.length && read.hasContent) posts.push({ permalink: page.url(), read }); // nothing post-shaped: treat the page itself as the post
          for (const link of links) {
            try {
              const pg = await ctx.newPage();
              await throttled(async () => {
                await pg.goto(link, { waitUntil: 'domcontentloaded', timeout: 45000 });
                await pg.waitForTimeout(2500);
              }, 4000);
              const r = await readPage(pg, platform);
              if (isLoginWall({ url: pg.url(), title: r.title, bodyText: r.bodyText, hasPostContent: r.hasContent })) {
                await dismissLoginPopup(pg, async () => { Object.assign(r, await readPage(pg, platform)); return r.hasContent; }, log);
              }
              if (r.hasContent) posts.push({ permalink: pg.url(), read: r });
              await pg.close();
            } catch (err) { log?.('WARN', `post ${link} skipped: ${String(err?.message || err).split('\n')[0]}`); }
          }
        }
        return { ...(await extractPosts(posts, deps)), loggedInNow };
      }
    } finally {
      await ctx.close().catch(() => {});
    }
    // genuine wall
    acct = loadAccount(platform);
    if (acct && !loggedInNow) {
      const cooling = acct.failedAt && Date.now() - acct.failedAt < COOLDOWN_MS && acct.status !== 'connected';
      if (!cooling) {
        log?.('INFO', `${PLATFORMS[platform].name} login required — signing in with the saved account`);
        const status = await ensureSession(platform, deps, { force: true });
        loggedInNow = true;
        acct = loadAccount(platform);
        if (status === 'connected') continue; // retry the link once with the new session
      }
    }
    return { rows: [], errors: [{ url, error: wallError(platform, acct?.status, !!acct) }] };
  }
}

async function extractPosts(posts, deps) {
  const { log } = deps;
  const rows = [];
  for (const { permalink, read } of posts) {
    const stamp = (read.time || '').slice(0, 10);
    const tag = (found, imgs = []) => found.forEach((d) => rows.push({ d: { ...d, publishDate: d.publishDate || stamp || null }, sourceUrl: permalink, docLinks: [], imgs }));
    let found = [];
    if (read.caption.length >= 40) found = await deps.llmExtract(read.caption, permalink, []);
    if (found.length) { tag(found, read.images.slice(0, 1).map((i) => i.src)); continue; }
    // No usable caption (or no tender in it): a picture-only post — read the images themselves.
    const blocks = await deps.imageBlocks(read.images.slice(0, 4));
    for (const { block, src } of blocks) {
      const got = await deps.llmExtract(read.caption, permalink, [block]);
      log?.('INFO', `post image ${src.slice(0, 80)} → ${got.length} row(s)`);
      tag(got, [src]);
    }
  }
  return { rows, errors: [] };
}

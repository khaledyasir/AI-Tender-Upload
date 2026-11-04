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

import { repairUrl } from './links-from-file.mjs';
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
const MAX_POSTS = 15; // default cap for pickPostLinks when a caller gives none (collectSocial passes socialLimits().maxPosts)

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
// Only the PATH says where we are: a link like /page/?checkpoint_src=any is a normal page that merely has "checkpoint" in its query.
const pathOf = (url) => { try { return new URL(url).pathname; } catch { return String(url).split(/[?#]/)[0]; } };

export function isLoginWall({ url = '', title = '', bodyText = '', hasPostContent = false }) {
  if (WALL_URL_RE.test(pathOf(url))) return true;
  if (hasPostContent) return false;
  return WALL_TEXT_RE.test(title) || WALL_TEXT_RE.test(bodyText.slice(0, 1500));
}

const CHALLENGE_RE = /(checkpoint|two_step|two_factor|\/challenge\/|auth_platform|confirm it.?s you|security code|verification code|suspicious|رمز الأمان|رمز التحقق|تأكيد هويتك|نشاط مشبوه)/i;
const BAD_PASSWORD_RE = /(password (that )?you.?ve entered is incorrect|incorrect password|wrong password|your password was incorrect|كلمة المرور (التي أدخلتها )?(غير صحيحة|خاطئة)|invalid username or password|isn.?t connected to an account)/i;

/** What happened after submitting the login form → 'connected' | 'needs_verification' | 'bad_credentials' | 'error'. */
export function classifyLoginOutcome({ url = '', text = '', cookieNames = [], platform }) {
  const need = PLATFORMS[platform]?.sessionCookie;
  // The URL is the reliable signal; the page text is not (a normal feed can mention "suspicious"), so a session cookie beats it.
  if (CHALLENGE_RE.test(pathOf(url))) return 'needs_verification';
  if (need && cookieNames.includes(need)) return 'connected';
  if (CHALLENGE_RE.test(text.slice(0, 2500))) return 'needs_verification';
  if (BAD_PASSWORD_RE.test(text)) return 'bad_credentials';
  return 'error';
}

// ── post URLs ───────────────────────────────────────────────────────────────────────────
const POST_PATH_RE = /\/(posts|photos?|videos?|reels?|permalink|p|tv|share\/(p|v|r))\b|story\.php|[?&](fbid|story_fbid)=\d/i;
// The same ?fbid= number appears in notification and security-alert links ("Was this you?"): those are never posts.
const NOT_POST_PATH_RE = /^\/(login_alerts|login|notifications|settings|help|security|checkpoint|friends|messages|marketplace|watch|gaming|events|groups|ads|business|bookmarks|saved|memories|recover|privacy)\b/i;
export const isPostUrl = (u) => POST_PATH_RE.test(u) && !NOT_POST_PATH_RE.test(pathOf(u));

/** One post permalink: same platform, post-shaped, tracking stripped. Returns null for anything else. */
function normalizePostUrl(h, platform) {
  let u;
  try { u = new URL(h); } catch { return null; }
  if (socialPlatform(u.href) !== platform || !isPostUrl(u.href)) return null;
  // Not posts: a page's Photos tab, and Facebook reels (video only, nothing to read).
  if (platform === 'facebook' && /\/(photos|reels?)(\/\d*)?\/?$/i.test(u.pathname) && !u.searchParams.has('fbid')) return null;
  const keep = ['fbid', 'story_fbid', 'id', 'v'];
  for (const k of [...u.searchParams.keys()]) if (!keep.includes(k)) u.searchParams.delete(k);
  u.hash = '';
  return u.href.replace(/\/$/, '');
}

/** Post permalinks from a profile/page's anchors: same platform, post-shaped, tracking stripped, deduped. */
export function pickPostLinks(hrefs, platform, limit = MAX_POSTS) {
  const out = new Set();
  for (const h of hrefs) {
    const n = normalizePostUrl(h, platform);
    if (n) out.add(n);
    if (out.size >= limit) break;
  }
  return [...out];
}

/** Same as pickPostLinks, but each result carries the link's visible text ("3d", "Yesterday at 3:15 PM"…), the post's age. */
export function pickPostAnchors(anchors, platform, limit = MAX_POSTS) {
  const byUrl = new Map();
  for (const a of anchors) {
    const n = normalizePostUrl(a.href, platform);
    if (!n) continue;
    const prev = byUrl.get(n);
    const text = (a.text || '').trim();
    // the timestamp link has SHORT text; keep the shortest non-empty one (a long one is a caption or a photo link)
    if (!prev) byUrl.set(n, { href: n, text });
    else if (text && (!prev.text || text.length < prev.text.length)) prev.text = text;
  }
  return [...byUrl.values()].slice(0, limit);
}

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const MONTHS = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/i;
// Arabic month names (Gulf/Egyptian and Levantine) → English, so "2 نوفمبر 2026 الساعة 5:13 م" reads like "2 Nov 2026".
const AR = (s) => `(?<![\\u0600-\\u06FF])(?:${s})(?![\\u0600-\\u06FF])`;
const ARABIC_MONTHS = [
  ['Jan', 'يناير|كانون الثاني'], ['Feb', 'فبراير|شباط'], ['Mar', 'مارس|آذار|اذار'], ['Apr', 'أبريل|ابريل|نيسان'],
  ['May', 'مايو|أيار|ايار'], ['Jun', 'يونيو|يونية|حزيران'], ['Jul', 'يوليو|يوليه|تموز'], ['Aug', 'أغسطس|اغسطس|آب'],
  ['Sep', 'سبتمبر|أيلول|ايلول'], ['Oct', 'أكتوبر|اكتوبر|تشرين الأول'], ['Nov', 'نوفمبر|تشرين الثاني'], ['Dec', 'ديسمبر|كانون الأول'],
].map(([en, ar]) => [new RegExp(AR(ar), 'g'), en]);
/** Arabic month names → English and the clock/weekday parts removed ("الإثنين، 2 نوفمبر 2026 الساعة 5:13 م" → "2 Nov 2026"). */
export function arabicDateToEnglish(s) {
  if (!/[؀-ۿ]/.test(s)) return s;
  let t = s;
  for (const [re, en] of ARABIC_MONTHS) t = t.replace(re, en);
  if (!MONTHS.test(t)) return s; // not an absolute date: leave "منذ 3 أيام" etc. to the relative rules
  return t.replace(/\s*(?:الساعة|في)\s+\d.*$/, '').replace(/^[؀-ۿ]+،\s*/, '').trim();
}

/**
 * How old a post is, from the text next to its link ("3d", "2 hrs", "Yesterday", "منذ 3 أيام", "October 12"…),
 * as a number of days, the LOWEST it could be, so "the post is at least this old". null when the text is not an age.
 * "3d" means 3 to 4 days, so 3; "2w" means 14 to 20 days, so 14. Hours and minutes are 0.
 */
export function postAgeDays(rawText, now = new Date()) {
  const t = arabicDateToEnglish(String(rawText || '').trim().replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d))));
  if (!t || t.length > 45) return null; // a timestamp link is short; anything longer is a caption
  const n = (re) => { const m = t.match(re); return m ? parseInt(m[1], 10) : null; };
  if (/\b(just now|now)\b|الآن|الان/i.test(t)) return 0;
  if (/\byesterday\b|أمس|امس/i.test(t)) return 1;
  let v;
  if ((v = n(/(\d+)\s*(?:s|sec|secs|seconds?|m|min|mins|minutes?|h|hr|hrs|hours?)\b/i)) != null) return 0;
  if ((v = n(/(\d+)\s*(?:d|days?)\b/i)) != null) return v;
  if ((v = n(/(\d+)\s*(?:w|wks?|weeks?)\b/i)) != null) return v * 7;
  if ((v = n(/(\d+)\s*(?:mo|mos|months?)\b/i)) != null) return v * 30;
  if ((v = n(/(\d+)\s*(?:y|yrs?|years?)\b/i)) != null) return v * 365;
  if (/دقيقة|دقائق|دقيقتين|ساعة|ساعات|ساعتين/.test(t)) return 0;
  if ((v = n(/(\d+)\s*(?:يوم|أيام|ايام)/)) != null) return v;
  if (/يومين/.test(t)) return 2;
  if (/(\d+)\s*(?:أسبوع|اسبوع|أسابيع|اسابيع)/.test(t)) return parseInt(t.match(/(\d+)/)[1], 10) * 7;
  if (/(\d+)\s*(?:شهر|أشهر|اشهر)/.test(t)) return parseInt(t.match(/(\d+)/)[1], 10) * 30;
  if (/(\d+)\s*(?:سنة|سنوات)/.test(t)) return parseInt(t.match(/(\d+)/)[1], 10) * 365;
  // an absolute date: "October 12", "12 October 2025", "Oct 12, 2025"
  if (MONTHS.test(t) && /\d/.test(t)) {
    const hasYear = /\b(19|20)\d{2}\b/.test(t);
    let d = new Date(hasYear ? t : `${t} ${now.getFullYear()}`);
    if (Number.isNaN(d.getTime())) return null;
    if (!hasYear && d.getTime() > now.getTime() + 86400000) d = new Date(d.getFullYear() - 1, d.getMonth(), d.getDate());
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const days = Math.floor((today - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000);
    return days >= 0 ? days : null;
  }
  return null;
}

/** ISO date (local) of the most recent day a post `ageDays` old could have been published. */
export const latestPostDay = (ageDays, now = new Date()) => {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ageDays);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/**
 * The post's own date from its page text, '' when it is not clearly there. A photo/post page has no <time> element, but its
 * header shows a line such as "Yesterday at 10:45 AM · 🌐" or "October 12 at 3:15 PM". Only a SHORT line that is nothing but a
 * timestamp, before the first long line of text, counts: a date mentioned inside a caption can never be taken for the post's date.
 */
export function headerDate(bodyText, now = new Date()) {
  const lines = String(bodyText || '').replace(/.͏/g, '').split('\n').map((l) => l.trim()).filter(Boolean);
  for (const l of lines) {
    if (l.length > 60) break;
    // Arabic / relative header: "الإثنين، 2 نوفمبر 2026 الساعة 5:13 م", "24 أكتوبر الساعة 8:05 ص", "منذ ٤ ساعات", "4 hours ago", "اليوم"
    const head = arabicDateToEnglish(l.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))).split(/\s*[·•]\s*/)[0].replace(/\s+(?:at|الساعة|في)\s+\d.*$/i, '').trim();
    if (head && head.split(/\s+/).length <= 5 && /^(?:\d|منذ|اليوم|أمس|امس|الآن|الان|just now|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d)/i.test(head)) {
      const age = /^اليوم/.test(head) ? 0 : postAgeDays(head, now);
      if (age != null) return latestPostDay(age, now);
    }
    const m = l.match(/^(?:(yesterday|today)\s+at\s+\d{1,2}:\d{2}(?:\s?[AP]M)?|((?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}(?:,\s*(?:19|20)\d{2})?)\s+at\s+\d{1,2}:\d{2}(?:\s?[AP]M)?)(?:\s*[·•].*)?$/i);
    if (!m) continue;
    if (m[1]) return latestPostDay(/^y/i.test(m[1]) ? 1 : 0, now);
    const age = postAgeDays(m[2], now);
    return age == null ? '' : latestPostDay(age, now);
  }
  return '';
}

/** True when a "post" page came back as Facebook's home feed (its composer text), so what was read is NOT the post. */
export const isFeedShaped = (t) => /^\s*(Home\s+)?Create a post\b/i.test(t || '') || /Create story\s+Share a photo, video or write something/i.test(String(t || '').slice(0, 300));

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
  if (!key) throw new Error('Saving social accounts is not set up yet. Ask your administrator to finish the setup.');
  fs.mkdirSync(DIR(), { recursive: true });
  fs.writeFileSync(fileFor(platform), encryptJson(acct, key), { mode: 0o600 });
}
export function setCredentials(platform, username, password) {
  if (!PLATFORMS[platform]) throw new Error('That social platform is not supported.');
  if (!username?.trim() || !password) throw new Error('Please enter both the username and the password.');
  saveAccount(platform, { username: username.trim(), password, storageState: null, status: 'unknown', lastLoginAt: '', lastError: '', failedAt: 0 });
}
export function deleteAccount(platform) {
  try { fs.unlinkSync(fileFor(platform)); } catch { /* already gone */ }
}
/** Safe-to-send view of every platform's account, never includes the password or cookies. */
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

// Signing in to the shared account must never happen twice at once (that is what raises a Facebook checkpoint).
// Everything else (reading pages) may overlap. One queue per platform.
const loginQueues = new Map();
export const withLoginLock = (platform, fn) => {
  const run = (loginQueues.get(platform) || Promise.resolve()).then(fn, fn);
  loginQueues.set(platform, run.catch(() => {}));
  return run;
};

// ── politeness: page loads START at least a gap apart (so the platforms don't see a burst), but may overlap ──
let nextSlot = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Resolve when it is this caller's turn to start a page load; each turn is reserved `gapMs` (+ a little jitter) after the last. */
export async function paced(gapMs = 5000) {
  const now = Date.now();
  const at = Math.max(now, nextSlot);
  nextSlot = at + gapMs + (gapMs ? Math.random() * 400 : 0);
  if (at > now) await sleep(at - now);
}

// ── browser helpers ─────────────────────────────────────────────────────────────────────
// Reads what we can use from the current page. Facebook/Instagram usually still serve og:* tags
// to a logged-out visitor for PUBLIC posts, so the caption survives even behind a popup.
// a small square profile picture (s200x200, p100x100, cp0_dst-jpg_s...) rather than a post's photo
const THUMB_RE = /[/_=]?[sp]\d{2,3}x\d{2,3}\b|cp0_dst|\/t39\.30808-1\//i;
const sameName = (a, b) => { const n = (s) => String(s || '').replace(/[\s\p{P}]+/gu, '').toLowerCase(); return !!n(a) && n(a) === n(b); };

async function readPage(page, platform) {
  const r = await page.evaluate(() => {
    const meta = (p) => document.querySelector(`meta[property="${p}"],meta[name="${p}"]`)?.getAttribute('content') || '';
    const art = document.querySelector('[role="article"], article');
    const msg = [...document.querySelectorAll('[data-ad-comet-preview="message"],[data-ad-preview="message"]')].map((e) => e.innerText).join('\n');
    const bigImgs = (root) => [...root.querySelectorAll('img')]
      .map((i) => ({ src: i.currentSrc || i.src, w: i.naturalWidth, h: i.naturalHeight, alt: i.alt || '' }))
      .filter((i) => i.src && /^https?:/.test(i.src) && i.w >= 300 && i.h >= 200 && !/profile|avatar|صورة الملف/i.test(i.alt));
    // On a photo page (/photo/?fbid=) the first article is the comments panel, the picture itself is outside it.
    let imgs = bigImgs(art || document);
    if (!imgs.length && art) imgs = bigImgs(document);
    // A photo page has no message element and its first "article" is the comments, so the post's own text is read from the
    // text blocks in document order (author, time, then the caption line by line, then the comments). Facebook hides decoy
    // letters in the author line, each followed by U+034F; they are removed. Leaf blocks only, so a wrapper is not repeated.
    const blocks = [...document.querySelectorAll('[dir="auto"]')]
      .filter((e) => !e.querySelector('[dir="auto"]') && !e.closest('[role="navigation"],[role="banner"]'))
      .map((e) => e.innerText.replace(/.͏/g, '').replace(/\s+/g, ' ').trim())
      .filter((t) => t.length >= 3);
    const photoText = [...new Set(blocks)].join('\n').slice(0, 1500);
    return {
      photoText,
      title: document.title,
      ogDesc: meta('og:description'),
      ogImage: meta('og:image'),
      msg,
      articleText: (art?.innerText || '').trim().slice(0, 4000),
      bodyText: (document.body?.innerText || '').trim().slice(0, 4000),
      imgs,
      time: document.querySelector('time[datetime]')?.getAttribute('datetime') || meta('article:published_time') || '',
      hrefs: [...document.querySelectorAll('a[href]')].map((a) => a.href),
      anchors: [...document.querySelectorAll('a[href]')].map((a) => ({ href: a.href, text: (a.getAttribute('aria-label') || a.textContent || '').trim().slice(0, 60) })),
    };
  });
  const caption = (r.msg || captionFromOg(r.ogDesc, platform) || (isPostUrl(page.url()) && r.photoText) || r.articleText || '').trim();
  const images = [...r.imgs];
  // og:image is the post's photo only on a post page; on a profile it is the profile / cover picture, and on a text-only post it
  // is the author's small profile picture (people, a logo): never a tender picture.
  if (r.ogImage && !images.length && isPostUrl(page.url()) && !THUMB_RE.test(r.ogImage)) images.push({ src: r.ogImage, w: 0, h: 0, alt: '' });
  const pageName = (r.title || '').replace(/^\(\d+\)\s*/, '').replace(/\s*[|\-–]\s*(?:Facebook|Instagram|فيسبوك|إنستغرام).*$/i, '').trim();
  const wallText = WALL_TEXT_RE.test(caption.slice(0, 300)); // a login page's og:description is generic marketing copy
  return { ...r, pageName, time: r.time || headerDate(r.bodyText), caption: wallText ? '' : caption, images, hasContent: !wallText && (caption.length >= 20 || images.length > 0) };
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

/**
 * Use the cookies of a session the admin logged into by hand in a normal browser, no automated login, so no
 * "new device" checkpoint. Accepts a Cookie-Editor / EditThisCookie JSON export, or a `name=value; name=value` header.
 */
export function importSessionCookies(platform, raw) {
  const cfg = PLATFORMS[platform];
  if (!cfg || !loadAccount(platform)) throw new Error('Please save the account username and password first.');
  const domain = platform === 'facebook' ? '.facebook.com' : '.instagram.com';
  const same = { no_restriction: 'None', none: 'None', lax: 'Lax', strict: 'Strict' };
  let list;
  const s = String(raw || '').trim();
  try {
    const j = JSON.parse(s);
    list = Array.isArray(j) ? j : j.cookies;
  } catch {
    list = s.split(/;\s*/).map((kv) => { const i = kv.indexOf('='); return i > 0 ? { name: kv.slice(0, i).trim(), value: kv.slice(i + 1).trim() } : null; });
  }
  const cookies = (list || []).filter((c) => c?.name && c.value != null).map((c) => ({
    name: String(c.name),
    value: String(c.value),
    domain: c.domain || domain,
    path: c.path || '/',
    expires: c.expirationDate ? Math.floor(c.expirationDate) : c.expires > 0 ? Math.floor(c.expires) : -1,
    httpOnly: !!c.httpOnly,
    secure: c.secure ?? true,
    sameSite: same[String(c.sameSite || '').toLowerCase()] || 'Lax',
  }));
  if (!cookies.some((c) => c.name === cfg.sessionCookie)) throw new Error(`The cookies you pasted do not show a signed-in ${cfg.name} account. Sign in to ${cfg.name} in your browser, then copy the cookies again.`);
  patchAccount(platform, { storageState: { cookies, origins: [] }, status: 'connected', lastLoginAt: new Date().toISOString(), lastError: '', failedAt: 0 });
  return 'connected';
}

// ── code entry: the platform texts/emails a code to a NEW device, and our browser is one. The login page is kept open
// for a few minutes so the admin can type the code into the app (submitLoginCode) instead of it being a dead end.
const CODE_URL_RE = /(two_step_verification|auth_platform\/codeentry|\/challenge\/.*code)/i;
const pendingLogin = new Map(); // platform → { ctx, page, timer }
const closePending = async (platform) => {
  const p = pendingLogin.get(platform);
  if (!p) return;
  pendingLogin.delete(platform);
  clearTimeout(p.timer);
  await p.ctx.close().catch(() => {});
};
const hold = (platform, ctx, page) => {
  const timer = setTimeout(() => closePending(platform), 10 * 60_000);
  timer.unref?.();
  pendingLogin.set(platform, { ctx, page, timer });
};

/** Type the emailed/texted code into the held login page and finish signing in. Returns the new status. */
export async function submitLoginCode(platform, code, deps = {}) {
  const { log } = deps;
  const cfg = PLATFORMS[platform];
  const held = pendingLogin.get(platform);
  const digits = String(code || '').replace(/\s+/g, '');
  if (!cfg || !digits) throw new Error('Please type the code you received.');
  if (!held) throw new Error('That sign-in has expired. Press Test login again to get a new code.');
  const { page, ctx } = held;
  try {
    await page.locator('input[type="text"]:visible, input[type="tel"]:visible, input[type="number"]:visible, input:not([type]):visible').first().fill(digits, { timeout: 8000 });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(5000);
    // "Save browser / Trust this device / Not now" style follow-up pages
    for (let i = 0; i < 3 && !(await ctx.cookies()).some((c) => c.name === cfg.sessionCookie); i++) {
      await page.locator('button:visible, [role="button"]:visible').filter({ hasText: /^(Save browser|Trust this device|Save|Continue|Done|This was me|Yes|متابعة|حفظ المتصفح|حفظ)$/i }).first().click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(3000);
    }
    const status = classifyLoginOutcome({
      url: page.url(),
      text: await page.evaluate(() => document.body?.innerText || '').catch(() => ''),
      cookieNames: (await ctx.cookies()).map((c) => c.name),
      platform,
    });
    if (status === 'needs_verification' && CODE_URL_RE.test(page.url())) {
      patchAccount(platform, { status: 'code_needed', lastError: 'That code was not accepted, check it and try again (or press Test login for a new one).' });
      return 'code_needed';
    }
    log?.(status === 'connected' ? 'INFO' : 'WARN', `${cfg.name} code entry → ${status}`);
    if (status === 'connected') patchAccount(platform, { storageState: await ctx.storageState(), status, lastLoginAt: new Date().toISOString(), lastError: '', failedAt: 0 });
    else patchAccount(platform, { storageState: null, status, lastError: `${cfg.name} did not accept the login after the code [${new URL(page.url()).pathname}]`, failedAt: Date.now() });
    await closePending(platform);
    return status;
  } catch (err) {
    await closePending(platform);
    throw err;
  }
}

/** Log the saved account in and store the resulting session. Returns the new status. */
export async function ensureSession(platform, deps, { force = false } = {}) {
  const acct = loadAccount(platform);
  const { log } = deps;
  if (!acct) return 'none';
  if (!force && acct.failedAt && Date.now() - acct.failedAt < COOLDOWN_MS && acct.status !== 'connected') return acct.status;
  const cfg = PLATFORMS[platform];
  await closePending(platform);
  const ctx = await deps.newContext(cfg.loginUrl, null);
  let keepOpen = false;
  try {
    const page = await ctx.newPage();
    await page.goto(cfg.loginUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForTimeout(2500);
    // cookie-consent banners
    for (const sel of ['[data-cookiebanner="accept_button"]', 'text=/^(Allow all cookies|Accept all|Allow essential and optional cookies|السماح بكل ملفات تعريف الارتباط)$/i']) {
      await page.locator(sel).first().click({ timeout: 1500 }).catch(() => {});
    }
    // Instagram's form has used both name pairs (username/password, then email/pass)
    const userSel = platform === 'facebook' ? 'input[name="email"]' : 'input[name="username"], input[name="email"]';
    const passSel = platform === 'facebook' ? 'input[name="pass"]' : 'input[name="password"], input[name="pass"]';
    await page.fill(userSel, acct.username, { timeout: 25000 });
    await page.waitForTimeout(400 + Math.random() * 600);
    await page.fill(passSel, acct.password, { timeout: 25000 });
    await page.waitForTimeout(300 + Math.random() * 500);
    await page.keyboard.press('Enter');
    // Slow pages are normal: keep looking for up to 30 s until the outcome is clear, instead of judging after a fixed pause.
    const judge = async () => classifyLoginOutcome({
      url: page.url(),
      text: await page.evaluate(() => document.body?.innerText || '').catch(() => ''),
      cookieNames: (await ctx.cookies()).map((c) => c.name),
      platform,
    });
    let status = 'error';
    for (const deadline = Date.now() + 30000; Date.now() < deadline; ) {
      await page.waitForTimeout(2000);
      status = await judge();
      if (status === 'connected') { await page.waitForTimeout(3000); status = await judge(); } // the cookie can appear just before a redirect to a checkpoint
      if (status !== 'error') break;
    }
    log?.(status === 'connected' ? 'INFO' : 'WARN', `${cfg.name} login → ${status}`);
    if (status === 'needs_verification' && CODE_URL_RE.test(page.url())) {
      hold(platform, ctx, page);
      keepOpen = true;
      patchAccount(platform, { storageState: null, status: 'code_needed', lastError: `${cfg.name} sent a code to the account's phone or email. Type it in below. It works for about 10 minutes.`, failedAt: 0 });
      return 'code_needed';
    }
    if (status === 'connected') {
      patchAccount(platform, { storageState: await ctx.storageState(), status, lastLoginAt: new Date().toISOString(), lastError: '', failedAt: 0 });
    } else {
      const msg = {
        needs_verification: `${cfg.name} wants to check that this is really you. Sign in once in a normal browser with this account and confirm it, then press Test login.`,
        bad_credentials: `${cfg.name} did not accept the saved username or password. Check them and save again.`,
        error: `The ${cfg.name} sign-in did not finish and we could not tell why. Press Test login to try again.`,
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
    if (!keepOpen) await ctx.close().catch(() => {});
  }
}

const wallError = (platform, status, hadAccount) => {
  const n = PLATFORMS[platform].name;
  if (!hadAccount) return `${n} only shows this page to signed-in users. Add a ${n} account in your Profile under Social accounts, or upload a screenshot of the post instead.`;
  if (status === 'code_needed') return `${n} sent a code and is waiting for it. Type the code in Social accounts. If it has expired, press Test login first to get a new one.`;
  if (status === 'needs_verification') return `${n} wants to check that this is really you. Sign in to ${n} once in a normal browser and confirm it, then press Test login in Social accounts.`;
  if (status === 'bad_credentials') return `${n} did not accept the saved password. Update it in Social accounts.`;
  if (status === 'connected') return `${n} will not show this page even when signed in. It may be private or for members only, or ${n} may have limited the saved account. Open it yourself in your browser. If other links fail the same way, sign in again in Social accounts (Test login, or import fresh cookies) or wait a few hours.`;
  return `${n} keeps asking to sign in again. It may have flagged the account. Try Test login in Social accounts, and if that fails wait a while and try again.`;
};

// ── memory of posts already read ────────────────────────────────────────────────────────
// A page is re-read on every run, and most of its posts never change. A post whose text was read and held NO tender is
// remembered (by its address + the start of its text) for 14 days, so the next run does not pay for the same answer again.
// Only "no tender" is remembered: a post that held a tender is always read again. Any problem with the file means "not seen".
const SEEN_TTL = 14 * 86400_000;
const SEEN_MAX = 3000;
const OPEN_TTL = 24 * 3600_000;
const seenStores = new Map();
export function seenPosts(file = path.join(DIR(), 'seen-posts.json')) {
  if (process.env.SOCIAL_SEEN === '0') return null;
  if (seenStores.has(file)) return seenStores.get(file);
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { /* no file yet */ }
  // The key is the WHOLE text the model is given (any change to it, even a new comment, means "read it again"), full-length digest.
  const hash = (text) => crypto.createHash('sha256').update(String(text || '').replace(/\s+/g, ' ').trim()).digest('hex');
  const get = (url, caption) => {
    const e = data[url];
    return e && e.h === hash(caption) && Date.now() - e.t < SEEN_TTL ? e : null;
  };
  const put = (url, caption, patch) => { data[url] = { ...(get(url, caption) || {}), h: hash(caption), t: Date.now(), ...patch }; };
  const store = {
    textNone: (url, caption) => !!get(url, caption)?.text,
    // pictures: also the same pictures (their file names; the signed part of a CDN address changes every time)
    picsDone: (url, caption, imgKey = '') => { const e = get(url, caption); return !!e?.pics && e.pk === hash(imgKey); },
    // A post that was read to the end with nothing in it is not even OPENED again for a day (every open is a load on the account).
    skipOpen: (link) => { const e = data[`open:${link}`]; return !!e && Date.now() - e.t < OPEN_TTL; },
    markOpened: (link) => { data[`open:${link}`] = { t: Date.now() }; },
    markTextNone: (url, caption) => put(url, caption, { text: 1 }),
    markPicsDone: (url, caption, imgKey = '') => put(url, caption, { pics: 1, pk: hash(imgKey) }),
    save() {
      try {
        const keep = Object.entries(data).filter(([, e]) => Date.now() - e.t < SEEN_TTL).sort((a, b) => b[1].t - a[1].t).slice(0, SEEN_MAX);
        data = Object.fromEntries(keep);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
        fs.renameSync(`${file}.tmp`, file);
      } catch { /* not saved: the next run simply reads those posts again */ }
    },
  };
  seenStores.set(file, store);
  return store;
}

// ── bounded, parallel post collection ───────────────────────────────────────────────────
// One link can be a whole Facebook page. It must answer within the time a proxy / browser will wait (~60 s), so the work is
// bounded: a handful of the NEWEST posts, a few at a time, each sent to Claude as soon as it is read, posts outside the
// chosen dates skipped before any Claude call, and a hard time budget after which what was found so far is returned.
const envInt = (name, fallback, min, max) => Math.min(max, Math.max(min, parseInt(process.env[name] || '', 10) || fallback));
export const socialLimits = () => ({
  maxPosts: envInt('SOCIAL_MAX_POSTS', 8, 1, 30),
  maxSeconds: envInt('SOCIAL_MAX_SECONDS', 50, 10, 240),
  concurrency: envInt('SOCIAL_CONCURRENCY', 3, 1, 5),
});

/** Run `fn` over `items` with at most `n` in flight; results keep the order of `items`. Errors are returned, not thrown. */
export async function mapPool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      try { out[i] = { ok: true, value: await fn(items[i], i) }; } catch (error) { out[i] = { ok: false, error }; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

/**
 * Collect post rows from a Facebook/Instagram link (one post, or a page/profile).
 * Returns { rows: [{ d, sourceUrl, docLinks, imgs }], errors: [{ url, error }], note? }, the shape
 * extract-url.mjs already post-processes (junk filter, dedupe, date window).
 * deps: { newContext(url, storageState), llmExtract(text, url, blocks), imageBlocks(images), outsideWindow?(time),
 *         cancelled?(), log }
 */
export async function collectSocial(url, platform, deps) {
  const { log } = deps;
  const limits = { ...socialLimits(), ...deps.limits }; // deps.limits lets tests run in milliseconds
  const started = Date.now();
  const deadline = started + limits.maxSeconds * 1000;
  const stopNow = () => Date.now() > deadline || !!deps.cancelled?.();
  let acct = loadAccount(platform);
  let loggedInNow = false;
  for (;;) {
    const sessionStamp = acct?.lastLoginAt || ''; // which sign-in this attempt is using
    const ctx = await deps.newContext(url, acct?.storageState || null);
    let wallStatus = null;
    try {
      const page = await ctx.newPage();
      await paced(limits.pageGapMs ?? 3000);
      const opened = await openProfile(page, url, platform, log);
      if (!opened) return { rows: [], errors: [{ url, error: `${PLATFORMS[platform].name} did not open this page. The link may be wrong, private or removed. Open it in your browser to check it.` }], loggedInNow };
      await page.waitForTimeout(2500);
      let read = await readPage(page, platform);
      const walled = () => isLoginWall({ url: page.url(), title: read.title, bodyText: read.bodyText, hasPostContent: read.hasContent });
      if (walled()) {
        log?.('INFO', 'login wall detected, trying to dismiss it');
        const ok = await dismissLoginPopup(page, async () => {
          read = await readPage(page, platform);
          return read.hasContent && !walled();
        }, log);
        if (!ok) wallStatus = 'wall';
      }
      if (!wallStatus) {
        // a single post: read it directly
        if (isPostUrl(page.url()) || isPostUrl(url)) {
          return { rows: await rowsFromPost({ permalink: page.url(), read }, deps), errors: [], loggedInNow };
        }
        // a page / profile: scroll a little, then read its newest posts a few at a time
        // With a start date, keep scrolling until the feed is clearly older than it (or stops growing), so EVERY post since that
        // date is found; without one, a few screens are enough for "the newest posts". Old posts are skipped unopened below.
        const anchorsOf = (r) => r.anchors || (r.hrefs || []).map((href) => ({ href, text: '' }));
        const postLimit = deps.beforeWindow ? Math.max(limits.maxPosts, 60) : limits.maxPosts;
        const maxScrolls = deps.beforeWindow ? 25 : 3;
        // Facebook removes posts from the page once they are scrolled past, so the links are collected after EVERY scroll
        // (first seen first = newest first); the links on screen at the end alone would miss the ones scrolled over.
        const collected = new Map();
        const collect = (r) => {
          for (const a of pickPostAnchors(anchorsOf(r), platform, 500)) {
            const prev = collected.get(a.href);
            if (!prev) collected.set(a.href, a);
            else if (a.text && (!prev.text || a.text.length < prev.text.length)) prev.text = a.text;
          }
        };
        collect(read);
        let seen = collected.size;
        let flat = 0;
        // Scrolling gets at most ~30% of the time budget (15 s): the posts still have to be opened and read after it.
        const scrollUntil = Date.now() + Math.min(15000, limits.maxSeconds * 300);
        for (let i = 0; i < maxScrolls && !stopNow() && (i === 0 || Date.now() < scrollUntil); i++) {
          await page.mouse.wheel(0, 2200);
          await page.waitForTimeout((deps.beforeWindow ? 1600 : 900) + Math.random() * 500);
          read = await readPage(page, platform);
          collect(read);
          if (!deps.beforeWindow) continue;
          const found = [...collected.values()];
          const old = found.filter((a) => { const age = postAgeDays(a.text); return age != null && deps.beforeWindow(latestPostDay(age)); }).length;
          flat = found.length > seen ? 0 : flat + 1;
          seen = found.length;
          if (old >= 3 || flat >= 4) break; // past the start date (a pinned old post at the top is not enough), or nothing new loads
        }
        // Photo posts (?fbid=) are numbered in the order they were made: read the newest first, so the old ones the page
        // lists early (a pinned or featured photo) are the ones left over when time runs out. Other posts keep their place.
        const all = [...collected.values()];
        const fbidOf = (a) => { const m = a.href.match(/[?&]fbid=(\d+)/); return m ? BigInt(m[1]) : null; };
        const byNewest = all.filter((a) => fbidOf(a) != null).sort((a, b) => (fbidOf(a) < fbidOf(b) ? 1 : fbidOf(a) > fbidOf(b) ? -1 : 0));
        const infos = all.map((a) => (fbidOf(a) != null ? byNewest.shift() : a)).slice(0, postLimit);
        const links = infos.map((i) => i.href);
        log?.('INFO', `profile/page → ${links.length} post link(s) (reading ${limits.concurrency} at a time, ${limits.maxSeconds}s budget)`);
        if (!links.length) {
          // nothing post-shaped to open: the page itself counts as a post only if it shows a real post message. A profile's header
          // (its name, "about" text, cover and profile pictures) is not a post, and was read as a tender with people's photos.
          const own = (read.msg || '').trim();
          const asPost = own.length >= 40 ? { ...read, caption: own, images: read.imgs || [] } : null;
          return { rows: asPost ? await rowsFromPost({ permalink: page.url(), read: asPost }, deps) : [], errors: [], loggedInNow };
        }
        let skippedForTime = 0;
        let outside = 0; // published AFTER the end date
        let older = 0; // published BEFORE the start date (opened or not)
        let notOpened = 0; // of those, how many were skipped without being opened
        let sawInWindow = false;
        // The feed is newest-first, so once it has clearly gone past the start date the rest is older still.
        // (A pinned old post can sit at the top, so a single old post is not enough to stop.)
        const feedPastStart = () => (older >= 2 && sawInWindow) || older >= 4;
        let opened = 0; // posts that loaded
        let dateSampleLogged = false;
        let knownSkipped = 0; // posts read to the end on an earlier run today, not opened again
        let walled = 0; // posts Facebook answered with its login page instead (the saved session is not accepted)
        let weak = 0; // of those, how many had no readable text (a changed Facebook page, or a limited account, shows up as most of them)
        const pendingImages = []; // posts whose text had no tender: their pictures are read after every post's text has been
        const results = await mapPool(infos, limits.concurrency, async (info, idx) => {
          const link = info.href;
          if (stopNow()) { skippedForTime++; return []; }
          if (deps.seen?.skipOpen(link)) { knownSkipped++; return []; } // read to the end within the last day, nothing in it
          if (deps.beforeWindow) {
            if (feedPastStart()) { older++; notOpened++; return []; }
            // the feed shows each post's age next to its link: a post that is clearly older than the start date is not even opened
            const age = postAgeDays(info.text);
            if (age != null && deps.beforeWindow(latestPostDay(age))) { older++; notOpened++; return []; }
          }
          const pg = await ctx.newPage();
          try {
            await paced(limits.postGapMs ?? 900);
            await pg.goto(link, { waitUntil: 'domcontentloaded', timeout: 30000 });
            await pg.waitForTimeout(1300);
            const r = await readPage(pg, platform);
            if (isLoginWall({ url: pg.url(), title: r.title, bodyText: r.bodyText, hasPostContent: r.hasContent })) {
              await dismissLoginPopup(pg, async () => { Object.assign(r, await readPage(pg, platform)); return r.hasContent && !WALL_URL_RE.test(pathOf(pg.url())); }, log);
            }
            // Still on the login page: this is NOT a post (its one picture is Facebook's own artwork), so it is not read as one.
            if (WALL_URL_RE.test(pathOf(pg.url()))) { walled++; return []; }
            // A post that opened as Facebook's home feed: what was read is NOT the post (and could be another page's ad). Give it
            // time, then load it once more; if it is still the feed, its text is dropped (the pictures are still read) rather
            // than sent to the model.
            if (isFeedShaped(r.caption)) {
              await pg.waitForTimeout(2500);
              Object.assign(r, await readPage(pg, platform));
              if (isFeedShaped(r.caption)) {
                await pg.goto(link, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
                await pg.waitForTimeout(2500);
                Object.assign(r, await readPage(pg, platform));
              }
              if (isFeedShaped(r.caption)) { log?.('WARN', `post ${link.slice(0, 90)} opened as the Facebook feed, its text was not read`); r.caption = ''; }
              else log?.('INFO', `post ${link.slice(0, 90)} opened as the feed first, read on the second try`);
            }
            opened++;
            if (r.caption.length < 40) weak++;
            if (!r.time && !dateSampleLogged) { dateSampleLogged = true; log?.('INFO', `no date found for ${link.slice(0, 80)}; the top of its page text: ${r.bodyText.slice(0, 350).replace(/\s+/g,' ')}`); }
            if (!r.hasContent) return [];
            if (deps.beforeWindow?.(r.time)) { older++; return []; } // published before the start date, not read
            if (deps.outsideWindow?.(r.time)) { outside++; return []; } // published after the end date, not read
            sawInWindow = true;
            const post = { permalink: pg.url(), read: r };
            const t = await textRows(post, deps);
            if (t.needsImages) pendingImages.push({ idx, post, link });
            else if (t.done) deps.seen?.markOpened(link);
            return t.rows;
          } finally {
            await pg.close().catch(() => {});
          }
        });
        const rows = [];
        results.forEach((r, i) => {
          if (r.ok) rows.push(...r.value);
          else log?.('WARN', `post ${links[i]} skipped: ${String(r.error?.message || r.error).split('\n')[0]}`);
        });
        // Pictures last (newest post first) with whatever time is left: a picture-only tender is found when there is time for it,
        // and when there is not, the note says so. No post's text is ever left unread for the sake of a picture.
        pendingImages.sort((a, b) => a.idx - b.idx);
        let picturesSkipped = 0;
        const pics = await mapPool(pendingImages, limits.concurrency, async ({ post, link }) => {
          if (stopNow()) { picturesSkipped++; return []; }
          const got = await imageRows(post, deps);
          if (!got.length && deps.seen?.picsDone(post.permalink, post.read.caption, imageKey(post.read))) deps.seen.markOpened(link);
          return got;
        });
        pics.forEach((r, i) => {
          if (r.ok) rows.push(...r.value);
          else log?.('WARN', `pictures of ${pendingImages[i].post.permalink} skipped: ${String(r.error?.message || r.error).split('\n')[0]}`);
        });
        deps.seen?.save();
        const unreadable = opened >= 5 && weak / opened >= 0.6;
        if (unreadable) log?.('WARN', `${weak} of ${opened} posts had no readable text, Facebook may have changed its page or be limiting this account`);
        log?.('INFO', `social: ${links.length - skippedForTime - notOpened} of ${links.length} post(s) opened in ${((Date.now() - started) / 1000).toFixed(1)}s, ${older} older than the start date (${notOpened} never opened), ${knownSkipped} read earlier and skipped, ${outside} newer than the end date, ${rows.length} row(s)`);
        const note = [
          skippedForTime ? `Read ${links.length - skippedForTime} of the ${links.length} newest posts before the ${limits.maxSeconds}s limit, run this link again to read the rest.` : '',
          picturesSkipped ? `The pictures of ${picturesSkipped} post(s) were not read before the ${limits.maxSeconds}s limit (their text was), run this link again to read them.` : '',
          unreadable ? `Most of these posts (${weak} of ${opened}) had no readable text. Facebook may have changed its page or be limiting the account, so "no tender" may not be true. Check Social accounts and try again later.` : '',
        ].filter(Boolean).join(' ') || undefined;
        // Most posts answered with the login page: the session is dead (expired, or Facebook is limiting the account). That is not
        // "no tender": sign in again like any other wall (below, once), or say plainly what is wrong.
        const sessionDead = walled >= 3 && walled >= (opened + walled) / 2;
        if (sessionDead) log?.('WARN', `${walled} of ${opened + walled} posts opened at the Facebook login page, the saved session is not accepted`);
        if (sessionDead && !loggedInNow) wallStatus = 'wall';
        else if (sessionDead) return { rows: [], errors: [{ url, error: wallError(platform, loadAccount(platform)?.status, !!loadAccount(platform)) }], loggedInNow };
        else return { rows, errors: [], note, stats: { posts: links.length - skippedForTime - notOpened, outside, older, notOpened }, loggedInNow };
      }
    } finally {
      await ctx.close().catch(() => {});
    }
    // genuine wall. Decided one link at a time: if another link signed in while this one was reading, use THAT session
    // (retry once) instead of signing in again.
    let retry = false;
    await withLoginLock(platform, async () => {
      acct = loadAccount(platform);
      if (acct && !loggedInNow) {
        if (acct.status === 'connected' && acct.storageState && (acct.lastLoginAt || '') !== sessionStamp) { retry = true; loggedInNow = true; return; }
        const cooling = acct.failedAt && Date.now() - acct.failedAt < COOLDOWN_MS && acct.status !== 'connected';
        // A session signed in recently is not expired, so this wall is specific to the link (private page, members-only group…).
        // Re-logging in for every such link is what makes Facebook raise a checkpoint and wipe the good session.
        const freshSession = acct.status === 'connected' && acct.storageState && Date.now() - Date.parse(acct.lastLoginAt || 0) < COOLDOWN_MS;
        if (!cooling && !freshSession && acct.status !== 'code_needed') { // code_needed: a login is waiting for its code, don't start another
          log?.('INFO', `${PLATFORMS[platform].name} login required, signing in with the saved account`);
          const status = await ensureSession(platform, deps, { force: true });
          loggedInNow = true;
          acct = loadAccount(platform);
          if (status === 'connected') retry = true; // retry the link once with the new session
        }
      }
    });
    if (retry) continue;
    return { rows: [], errors: [{ url, error: wallError(platform, acct?.status, !!acct) }] };
  }
}

/**
 * Open a page / profile. If that fails, try its tidy form (CSV leftovers and tracking removed) and, on Facebook, the
 * mobile site, before giving up. Returns false when nothing opened: the caller reports it, it never throws.
 */
async function openProfile(page, url, platform, log) {
  const tidy = repairUrl(url);
  const tries = [url];
  if (tidy && tidy !== url) tries.push(tidy);
  if (platform === 'facebook') {
    try { const m = new URL(tidy || url); if (/^(www\.)?facebook\.com$/i.test(m.hostname)) { m.hostname = 'm.facebook.com'; tries.push(m.href); } } catch { /* not a URL */ }
  }
  for (const [i, target] of tries.entries()) {
    try {
      // the address as given gets the full wait; the tidy / mobile alternatives are quick tries so a dead page cannot eat minutes
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: i === 0 ? 45000 : 15000 });
      if (target !== url) log?.('INFO', `opened the tidy address instead: ${target}`);
      return true;
    } catch (err) {
      log?.('WARN', `could not open ${target}: ${String(err?.message || err).split('\n')[0]}`);
    }
  }
  return false;
}

// The same pictures, whatever the signed part of their CDN address says that day: the file names only.
const imageKey = (read) => read.images.slice(0, 3).map((i) => { try { return new URL(i.src).pathname; } catch { return i.src; } }).join('|');

const rowTagger = (rows, permalink, read) => {
  const stamp = (read.time || '').slice(0, 10);
  // the page's own name ("عقد ادارة مياه محافظة معان") is not a tender, even when it contains the word "contract"
  return (found, imgs) => found.filter((d) => !sameName(d.tndrNameAr, read.pageName) && !sameName(d.tndrNameEn, read.pageName)).forEach((d) => rows.push({ d: { ...d, publishDate: d.publishDate || stamp || null }, sourceUrl: permalink, docLinks: [], imgs }));
};

/**
 * Step 1 for ONE post: tender rows from its caption. `needsImages` is true when the caption gave none (picture-only post, or
 * news text): the pictures then still have to be read (imageRows). A page reads every post's caption first and the pictures
 * afterwards, so a short time budget can only ever cut off picture reads, never leave a post's text unread.
 */
export async function textRows({ permalink, read }, deps) {
  const rows = [];
  const { seen } = deps;
  deps.log?.('INFO', `post ${permalink.slice(0, 90)}: caption ${read.caption.length} chars, ${read.images.length} image(s), date ${read.time ? read.time.slice(0, 10) : 'unknown'}${read.caption ? `, starts "${read.caption.slice(0, 160).replace(/\s+/g, ' ')}"` : ''}`);
  if (seen?.textNone(permalink, read.caption)) { // read before, no tender in its text: not paid for again
    deps.log?.('INFO', `post ${permalink.slice(0, 90)}: read before, no tender in its text`);
    const needsImages = read.images.length > 0 && !seen.picsDone(permalink, read.caption, imageKey(read));
    return { rows, needsImages, done: !needsImages };
  }
  const found = read.caption.length >= 40 ? await deps.llmExtract(read.caption, permalink, []) : [];
  rowTagger(rows, permalink, read)(found, read.images.slice(0, 1).map((i) => i.src));
  // only a COMPLETE answer that was empty is "no tender"; no answer, a cut-off or a malformed one is a hiccup and is read again next time
  if (!found.length && read.caption.length >= 40 && found.confirmed === true && !deps.cancelled?.()) seen?.markTextNone(permalink, read.caption);
  // done: read to the end with nothing in it (a confirmed empty answer, and no picture left to read)
  return { rows, needsImages: !found.length && read.images.length > 0, done: !found.length && found.confirmed === true && read.caption.length >= 40 && read.images.length === 0 };
}

/** Step 2 for ONE post: tender rows from its pictures (up to 3), each read on its own so a row stays tied to its picture. */
export async function imageRows({ permalink, read }, deps) {
  const rows = [];
  const tag = rowTagger(rows, permalink, read);
  const blocks = await deps.imageBlocks(read.images.slice(0, 3));
  let complete = blocks.failed === 0; // every picture was fetched
  for (const { block, src } of blocks) {
    if (deps.cancelled?.()) { complete = false; break; }
    const got = await deps.llmExtract(read.caption, permalink, [block]);
    if (got.confirmed !== true) complete = false;
    deps.log?.('INFO', `post image ${src.slice(0, 80)} → ${got.length} row(s)`);
    tag(got, [src]);
  }
  // "pictures read, no tender" is remembered only when every picture was fetched and every answer was complete
  if (complete && blocks.length && !rows.length) deps.seen?.markPicsDone(permalink, read.caption, imageKey(read));
  return rows;
}

/** Tender rows from ONE post: its caption first, then (picture-only post / no tender in the text) its images. */
async function rowsFromPost(post, deps) {
  const t = await textRows(post, deps);
  return t.needsImages ? [...t.rows, ...(await imageRows(post, deps))] : t.rows;
}

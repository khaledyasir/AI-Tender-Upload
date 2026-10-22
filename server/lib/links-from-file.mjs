// Pull every http(s) link out of an uploaded file of (almost) any type, so the Links tab can take
// a browser bookmarks export, a CSV, an Excel sheet, a Word/PowerPoint file, a PDF or plain text.
//
//   html / csv / txt / json / md …   → read as text
//   xlsx / docx / pptx / ods / odt   → ZIP of XML: scanned entry by entry (cell hyperlinks live in the .rels files)
//   pdf                              → raw bytes plus every Flate-compressed stream (link annotations are compressed)
//   xls / doc / other binary         → scanned as both 8-bit and UTF-16 text
//
// Pure functions only (no I/O) so they are unit-tested directly.

import zlib from 'node:zlib';

const MAX_LINKS = 5000;
const MAX_ENTRY_BYTES = 25 * 1024 * 1024; // one decompressed ZIP entry / PDF stream
const MAX_TOTAL_BYTES = 64 * 1024 * 1024; // ALL decompression for one file, a per-entry cap alone lets 400 entries add up to 10 GB
const MAX_ENTRIES = 400;
const MAX_MATCHES = 100_000; // URL-looking strings examined per text, duplicates included, repeats must not buy unlimited CPU
const MAX_PDF_STREAMS = 3000;
const budgetOf = () => ({ left: MAX_TOTAL_BYTES });

// Deflate cannot expand data more than ~1032:1, so when an inflate FAILS partway (truncated stream, corrupt tail, over the
// limit) this is an upper bound on the work it did. Failures are charged this much, they must never be free.
const MAX_DEFLATE_RATIO = 1032;
const failedWork = (compressedBytes, limit) => Math.min(limit, compressedBytes * MAX_DEFLATE_RATIO);
// A zlib stream starts with a 2-byte header: method 8 in the low nibble and (CMF*256+FLG) divisible by 31.
const looksLikeZlib = (b) => b.length > 2 && (b[0] & 0x0f) === 8 && ((b[0] << 8) | b[1]) % 31 === 0;

// Namespace / schema URLs that appear inside every Office file and are never links the user means.
const NOISE_HOSTS = /(^|\.)(rss\.app|schemas\.openxmlformats\.org|schemas\.microsoft\.com|schemas\.xmlsoap\.org|w3\.org|purl\.org|openoffice\.org|ns\.adobe\.com|docs\.oasis-open\.org|oasis-open\.org|xml\.org|openxmlformats\.org|apache\.org|mozilla\.org)$/i;

const URL_RE = /https?:\/\/[^\s<>"'`\\^{}|\u0000-\u001f\u007f-\u009f]+/gi;

const decodeEntities = (s) =>
  s.replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#x27;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));

// A spreadsheet row such as
//   https://www.facebook.com/Page/,Facebook,https://rss.app/feeds/x.xml,True,OK
// has no spaces, so it matches as ONE giant "link". A comma that starts the next cell (a second link, or a short word
// followed by another comma) ends the link. Commas inside a real address (/place/Foo,+Bar) are left alone.
const CELL_COMMA = /,(?=https?:\/\/|[^,\/?#=&\s]{1,30},)/;
const SOCIAL_HOST = /(^|\.)(facebook\.com|instagram\.com)$/i;

/** A Facebook / Instagram address without its trailing slash(es): ".../Page/" and ".../Page" are the same page. */
const tidySocial = (href) => {
  try {
    const p = new URL(href);
    if (!SOCIAL_HOST.test(p.hostname)) return href;
    p.pathname = p.pathname.replace(/\/+$/, '') || '/';
    return p.pathname === '/' ? p.href : p.href.replace(/\/$/, '');
  } catch { return href; }
};

/** Normalise one raw match: decode entities, strip trailing punctuation, reject non-links / schema noise. */
function clean(raw) {
  let u = decodeEntities(raw).replace(/[.,;:!?)\]}>*]+$/, '');
  // a URL cut off by a PDF/Word line break or an unmatched ")" from prose
  if (u.endsWith(')') && !u.includes('(')) u = u.slice(0, -1);
  try {
    const p = new URL(u);
    if (!/^https?:$/.test(p.protocol) || !p.hostname.includes('.')) return null;
    if (NOISE_HOSTS.test(p.hostname)) return null;
    return tidySocial(p.href);
  } catch {
    return null;
  }
}

/** Every distinct link in a string, in order of first appearance. */
export function linksInText(text) {
  const out = new Set();
  let seen = 0;
  outer: for (const m of text.matchAll(URL_RE)) {
    // one match can hold several cells of a CSV row: take each piece that is itself a link
    for (const piece of m[0].split(CELL_COMMA)) {
      if (!/^https?:\/\//i.test(piece)) continue;
      const u = clean(piece);
      if (u) out.add(u);
      if (out.size >= MAX_LINKS || ++seen >= MAX_MATCHES) break outer;
    }
  }
  return [...out];
}

// ── ZIP (OOXML / ODF) ───────────────────────────────────────────────────────────────────
/** Names of the entries, read from the central directory only, nothing is decompressed. */
export function zipNames(buf) {
  return [...zipEntries(buf, { want: () => false, names: true })].map((e) => e.name);
}

/**
 * Minimal reader using the central directory. Yields { name, data } for entries `want(name)` accepts.
 * Decompression is bounded: each entry by MAX_ENTRY_BYTES and the whole archive by the shared `budget`.
 * With `names: true` it yields every entry name without touching the data.
 */
export function* zipEntries(buf, { want = () => true, names = false, budget = budgetOf() } = {}) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return;
  const count = Math.min(buf.readUInt16LE(eocd + 10), MAX_ENTRIES);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= buf.length && buf.readUInt32LE(p) === 0x02014b50; n++) {
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const rawSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (names) { yield { name }; continue; }
    if (!want(name)) continue; // media, fonts, thumbnails… are never unpacked
    if (budget.left <= 0) return; // the file has used up its decompression allowance
    if (rawSize > MAX_ENTRY_BYTES) continue; // declared size already over the cap (the inflate limit below still guards a lying header)
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + compSize);
    const limit = Math.min(MAX_ENTRY_BYTES, budget.left);
    let data = null;
    try {
      data = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: limit }) : null;
    } catch {
      // Corrupt, truncated, or it inflated past `limit` despite a small declared size: some work was done, so it is
      // charged, otherwise 400 lying entries would each cost 25 MB for free.
      budget.left -= failedWork(raw.length, limit);
      continue;
    }
    if (!data) continue;
    budget.left -= Math.min(data.length, limit);
    if (data.length > limit) continue; // a stored entry bigger than what is left
    yield { name, data };
  }
}

function linksFromZip(buf) {
  const out = new Set();
  for (const { name, data } of zipEntries(buf, { want: (n) => /\.(xml|rels|html?|txt|csv|json)$/i.test(n) })) {
    for (const u of linksInText(data.toString('utf8'))) out.add(u);
    if (out.size >= MAX_LINKS) break;
  }
  return [...out];
}

// ── PDF ──────────────────────────────────────────────────────────────────────────────────
function linksFromPdf(buf) {
  const out = new Set(linksInText(buf.toString('latin1')));
  const s = buf.toString('latin1');
  const re = /stream\r?\n/g;
  const budget = budgetOf();
  let m;
  let streams = 0;
  while ((m = re.exec(s)) && out.size < MAX_LINKS && budget.left > 0 && streams++ < MAX_PDF_STREAMS) {
    const end = s.indexOf('endstream', re.lastIndex);
    if (end < 0) break;
    const body = buf.subarray(re.lastIndex, end);
    re.lastIndex = end + 9;
    if (!looksLikeZlib(body)) continue; // image / font / plain-text streams: nothing to inflate, and nothing charged
    const limit = Math.min(MAX_ENTRY_BYTES, budget.left);
    try {
      const inflated = zlib.inflateSync(body, { maxOutputLength: limit });
      budget.left -= inflated.length;
      for (const u of linksInText(inflated.toString('latin1'))) out.add(u);
    } catch {
      // truncated / corrupt / over the limit, whatever it managed to inflate before failing is charged
      budget.left -= failedWork(body.length, limit);
    }
  }
  return [...out];
}

const looksBinary = (buf) => buf.subarray(0, 8000).includes(0);

const swap16 = (b) => { const c = Buffer.from(b); c.swap16(); return c; };

/** Links in any uploaded file. Returns { links, kind }. */
export function linksFromBuffer(buf, name = '') {
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) return { links: linksFromZip(buf), kind: 'zip' };
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') return { links: linksFromPdf(buf), kind: 'pdf' };
  // UTF-16 text (Excel "Unicode text", Notepad) announces itself with a BOM
  if (buf[0] === 0xff && buf[1] === 0xfe) return { links: linksInText(buf.toString('utf16le')), kind: 'text' };
  if (buf[0] === 0xfe && buf[1] === 0xff) return { links: linksInText(swap16(buf).toString('utf16le')), kind: 'text' };
  if (!looksBinary(buf)) return { links: linksInText(buf.toString('utf8')), kind: 'text' };
  // old .xls / .doc and anything else binary: strings are stored 8-bit or UTF-16LE
  const out = new Set([...linksInText(buf.toString('latin1')), ...linksInText(buf.toString('utf16le')), ...linksInText(buf.subarray(1).toString('utf16le'))]);
  return { links: [...out].slice(0, MAX_LINKS), kind: 'binary' };
}

// ── Problems: say WHY a file could not be imported ───────────────────────────────────────
// `problem` codes (the page turns each into a plain-language message, English + Arabic):
//   empty · image · media · executable · archive · encrypted · corrupt · unsupported · no_links
const startsWith = (buf, ...bytes) => bytes.every((b, i) => buf[i] === b);
const ascii = (buf, from, str) => buf.toString('latin1', from, from + str.length) === str;

function sniffKind(buf) {
  if (startsWith(buf, 0x89, 0x50, 0x4e, 0x47) || startsWith(buf, 0xff, 0xd8, 0xff) || ascii(buf, 0, 'GIF8') || ascii(buf, 0, 'BM') ||
      startsWith(buf, 0x49, 0x49, 0x2a, 0x00) || startsWith(buf, 0x4d, 0x4d, 0x00, 0x2a) || (ascii(buf, 0, 'RIFF') && ascii(buf, 8, 'WEBP'))) return 'image';
  if (ascii(buf, 0, 'ID3') || startsWith(buf, 0xff, 0xfb) || ascii(buf, 4, 'ftyp') || ascii(buf, 0, 'OggS') || ascii(buf, 0, 'fLaC') ||
      startsWith(buf, 0x1a, 0x45, 0xdf, 0xa3) || (ascii(buf, 0, 'RIFF') && (ascii(buf, 8, 'AVI ') || ascii(buf, 8, 'WAVE')))) return 'media';
  if (ascii(buf, 0, 'MZ') || startsWith(buf, 0x7f, 0x45, 0x4c, 0x46)) return 'executable';
  if (ascii(buf, 0, 'Rar!') || startsWith(buf, 0x37, 0x7a, 0xbc, 0xaf) || startsWith(buf, 0x1f, 0x8b)) return 'archive';
  return '';
}

const OLE2 = [0xd0, 0xcf, 0x11, 0xe0];

/** Like linksFromBuffer, but when there is nothing to import it says why. → { links, kind, problem } */
export function inspectFile(buf, name = '') {
  if (!buf?.length) return { links: [], kind: '', problem: 'empty' };
  const sniffed = sniffKind(buf);
  if (sniffed) return { links: [], kind: sniffed, problem: sniffed };

  if (startsWith(buf, 0x50, 0x4b, 0x03, 0x04)) {
    const names = zipNames(buf);
    if (!names.length) return { links: [], kind: 'zip', problem: 'corrupt' };
    const office = names.some((n) => n === '[Content_Types].xml' || n === 'content.xml' || n === 'mimetype' || /^(xl|word|ppt)\//.test(n));
    if (!office) return { links: [], kind: 'zip', problem: 'archive' };
  }
  if (startsWith(buf, ...OLE2) && (buf.includes(Buffer.from('EncryptedPackage', 'utf16le')) || buf.includes(Buffer.from('EncryptionInfo', 'utf16le')))) {
    return { links: [], kind: 'binary', problem: 'encrypted' };
  }

  const res = linksFromBuffer(buf, name);
  if (res.links.length) return res;
  if (res.kind === 'pdf') return { ...res, problem: buf.includes('/Encrypt') ? 'encrypted' : 'no_links' };
  // a binary we don't recognise (not an old Office file): this isn't a document we can read
  if (res.kind === 'binary' && !startsWith(buf, ...OLE2)) return { ...res, problem: 'unsupported' };
  return { ...res, problem: 'no_links' };
}

const BROKEN_SOCIAL_EXTRA = /[?#].*$/;

/** The same address with "www." added or removed: many sites only answer on one of the two. '' when it makes no sense. */
export function alternateWww(url) {
  try {
    const p = new URL(url);
    if (!p.hostname.includes('.') || /^\d+(\.\d+){3}$/.test(p.hostname)) return '';
    p.hostname = p.hostname.startsWith('www.') ? p.hostname.slice(4) : `www.${p.hostname}`;
    return p.href;
  } catch { return ''; }
}

/**
 * A cleaned-up version of a link that did not open, or the same string when there is nothing to repair:
 * cut at the next CSV cell, drop trailing slashes/punctuation, and for Facebook / Instagram drop tracking
 * parameters. Used to try a broken-looking link once more in its tidy form.
 */
export function repairUrl(url) {
  const first = String(url || '').split(CELL_COMMA)[0].trim();
  const cleaned = clean(first);
  if (!cleaned) return String(url || '');
  try {
    const p = new URL(cleaned);
    if (SOCIAL_HOST.test(p.hostname)) return tidySocial(p.origin + p.pathname).replace(BROKEN_SOCIAL_EXTRA, '');
    return cleaned;
  } catch { return cleaned; }
}

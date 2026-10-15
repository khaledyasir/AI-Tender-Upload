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
const MAX_ENTRY_BYTES = 25 * 1024 * 1024; // per decompressed ZIP entry / PDF stream — a zip-bomb guard
const MAX_ENTRIES = 400;

// Namespace / schema URLs that appear inside every Office file and are never links the user means.
const NOISE_HOSTS = /(^|\.)(schemas\.openxmlformats\.org|schemas\.microsoft\.com|schemas\.xmlsoap\.org|w3\.org|purl\.org|openoffice\.org|ns\.adobe\.com|docs\.oasis-open\.org|oasis-open\.org|xml\.org|openxmlformats\.org|apache\.org|mozilla\.org)$/i;

const URL_RE = /https?:\/\/[^\s<>"'`\\^{}|\u0000-\u001f\u007f-\u009f]+/gi;

const decodeEntities = (s) =>
  s.replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#x27;|&apos;/gi, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));

/** Normalise one raw match: decode entities, strip trailing punctuation, reject non-links / schema noise. */
function clean(raw) {
  let u = decodeEntities(raw).replace(/[.,;:!?)\]}>*]+$/, '');
  // a URL cut off by a PDF/Word line break or an unmatched ")" from prose
  if (u.endsWith(')') && !u.includes('(')) u = u.slice(0, -1);
  try {
    const p = new URL(u);
    if (!/^https?:$/.test(p.protocol) || !p.hostname.includes('.')) return null;
    if (NOISE_HOSTS.test(p.hostname)) return null;
    return p.href;
  } catch {
    return null;
  }
}

/** Every distinct link in a string, in order of first appearance. */
export function linksInText(text) {
  const out = new Set();
  for (const m of text.matchAll(URL_RE)) {
    const u = clean(m[0]);
    if (u) out.add(u);
    if (out.size >= MAX_LINKS) break;
  }
  return [...out];
}

// ── ZIP (OOXML / ODF) ───────────────────────────────────────────────────────────────────
/** Minimal reader: yields { name, data } for each entry, using the central directory. */
export function* zipEntries(buf) {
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
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) continue;
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + compSize);
    try {
      const data = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: MAX_ENTRY_BYTES }) : null;
      if (data) yield { name, data };
    } catch { /* corrupt / oversized entry — skip it */ }
  }
}

function linksFromZip(buf) {
  const out = new Set();
  for (const { name, data } of zipEntries(buf)) {
    if (!/\.(xml|rels|html?|txt|csv|json)$/i.test(name)) continue; // skip media, fonts, binaries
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
  let m;
  while ((m = re.exec(s)) && out.size < MAX_LINKS) {
    const end = s.indexOf('endstream', re.lastIndex);
    if (end < 0) break;
    try {
      const inflated = zlib.inflateSync(buf.subarray(re.lastIndex, end), { maxOutputLength: MAX_ENTRY_BYTES });
      for (const u of linksInText(inflated.toString('latin1'))) out.add(u);
    } catch { /* not a Flate stream (image, font…) */ }
    re.lastIndex = end + 9;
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
    const names = [...zipEntries(buf)].map((e) => e.name);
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

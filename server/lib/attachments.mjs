// Copy a tender's remote documents / images onto the server and (optionally) let
// Claude read them to fill fields the listing left blank.
//
// Why store them: portal links rot, sit behind sessions, or are served as
// "downloads" the review UI can't preview. A local copy under /data/<CC>/attachments
// is always viewable and stays with the tender. Files are named by content hash,
// so re-scraping the same notice never creates a duplicate.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { downloadFile } from '../extract-url.mjs';
import { enrichFromDoc } from './pdf-enrich.mjs';

export const dataBaseDir = path.join(process.cwd(), 'data');
const MAX_FILES_PER_TENDER = 5;

/** Write a buffer under data/<CC>/attachments and return its public URL. */
export function saveAttachment(country, buf, ext) {
  const cc = /^[A-Z]{2}$/.test(country) ? country : 'JO';
  const dir = path.join(dataBaseDir, cc, 'attachments');
  fs.mkdirSync(dir, { recursive: true });
  const name = `${crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20)}.${ext}`;
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
  return `/data/${cc}/attachments/${name}`;
}

/**
 * Localise t.attachmentUrls (remote → /data/...), set t.attachment to the first
 * file, and — when `enrich` — read the first PDF/Word file with Claude to fill
 * missing fields. A file that can't be fetched keeps its remote URL; never throws.
 */
export async function processTenderFiles(t, { country, anthropic, model, enrich = false, log = () => {} } = {}) {
  const urls = [...new Set([...(t.attachmentUrls || []), t.attachment].filter(Boolean))];
  const remote = urls.filter((u) => /^https?:\/\//i.test(u)).slice(0, MAX_FILES_PER_TENDER);
  if (!remote.length) return;
  const cc = String(country || t.country || 'JO').toUpperCase();
  const local = new Map(); // remote url -> /data url
  let docForClaude = null;
  for (const u of remote) {
    try {
      const f = await downloadFile(u);
      local.set(u, saveAttachment(cc, f.buf, f.ext));
      if (!docForClaude && (f.mime === 'application/pdf' || f.ext === 'docx')) docForClaude = f;
    } catch (err) {
      log('WARN', `attachment ${u} not saved: ${String(err?.message || err).split('\n')[0]}`);
    }
  }
  if (local.size) {
    t.attachmentUrls = urls.map((u) => local.get(u) || u);
    t.attachment = t.attachmentUrls[0] || '';
    log('INFO', `saved ${local.size}/${remote.length} attachment(s) for "${(t.tndrNameEn || t.tenderNumber || '').slice(0, 50)}"`);
  }
  if (enrich && docForClaude) await enrichFromDoc(t, anthropic, model, docForClaude.buf, docForClaude.mime);
}

/** processTenderFiles over many tenders, 4 at a time (be polite to portal servers). */
export async function processAllTenderFiles(tenders, opts) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(4, tenders.length) }, async () => {
    while (i < tenders.length) await processTenderFiles(tenders[i++], opts);
  }));
}

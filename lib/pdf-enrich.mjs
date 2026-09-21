// Fill in fields a tender's listing page left blank by opening its linked spec
// document (PDF/.docx) and asking Claude to read just the missing pieces.
// Shared by the scheduled scraper AND the manual URL/queue path — both call
// this the same way. Best-effort: any failure (no link, download error,
// unreadable file) just leaves the tender as extracted, never throws.
import { assertFetchableUrl, DOC_RE, DOC_URL_RE } from '../extract-url.mjs';
import { sourceBlockFor, DOCX_TYPE } from './extraction.mjs';
import { logUsage } from './usage.mjs';

const PDF_MAX_BYTES = 12 * 1024 * 1024;

// Fields worth pulling from the spec document when the listing page itself
// didn't state them — these are the ones that routinely live in the PDF, not
// the listing text.
export const PDF_FILL_FIELDS = [
  'tenderNumber', 'deadline', 'tenderPrice', 'bidBond', 'submissionLocation', 'qualifications',
];

export async function enrichFromPdf(t, anthropic, model) {
  const link = (t.attachmentUrls || []).find((u) => DOC_RE.test(u) || DOC_URL_RE.test(u)) || t.attachment || '';
  if (!link || !/^https?:\/\//i.test(link)) return;
  const missing = PDF_FILL_FIELDS.filter((f) => !(t[f] || '').toString().trim());
  if (!missing.length) return;
  try {
    await assertFetchableUrl(link);
    const resp = await fetch(link, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
    if (!resp.ok) return;
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > PDF_MAX_BYTES || buf.length < 100) return;
    const ct = (resp.headers.get('content-type') || '').toLowerCase();
    const mediaType =
      ct.includes('pdf') || /\.pdf(\?|#|$)/i.test(link) ? 'application/pdf' :
      ct.includes('word') || /\.docx?(\?|#|$)/i.test(link) ? DOCX_TYPE : '';
    if (!mediaType) return;
    const block = await sourceBlockFor(mediaType, buf);
    const r = await anthropic.messages.create({
      model,
      max_tokens: 900,
      system:
        'You read ONE government tender document and reply with ONLY a compact JSON object. ' +
        'Allowed keys: "tenderNumber", "deadline" (ISO 8601), "tenderPrice" (e.g. "25 JOD"), ' +
        '"bidBond" (amount or "%"), "submissionLocation", "qualifications" (required classifications, ≤180 chars). ' +
        'Include a key only if the document clearly states it. No prose, no markdown.',
      messages: [
        { role: 'user', content: [block, { type: 'text', text: `Fill only these missing fields if present: ${missing.join(', ')}.` }] },
      ],
    });
    logUsage('pdf_enrich', model, r.usage);
    const txt = r.content.find((c) => c.type === 'text')?.text || '';
    const obj = JSON.parse((txt.match(/\{[\s\S]*\}/) || ['{}'])[0]);
    for (const f of missing) {
      if (obj[f] && String(obj[f]).trim()) t[f] = String(obj[f]).trim();
    }
  } catch {
    /* leave the tender as extracted */
  }
}

// Fill in fields a tender's listing page left blank by reading its spec document
// (PDF/.docx) with Claude. Called from lib/attachments.mjs (which already has the
// file downloaded) by BOTH the scheduled scraper and the manual URL/queue path.
// Best-effort: any failure just leaves the tender as extracted, never throws.
import { sourceBlockFor, DOCX_TYPE } from './extraction.mjs';
import { logUsage } from './usage.mjs';

// Fields worth pulling from the spec document when the listing page itself
// didn't state them — these are the ones that routinely live in the PDF, not
// the listing text.
export const PDF_FILL_FIELDS = [
  'tenderNumber', 'publishDate', 'deadline', 'openingDate', 'tenderPrice', 'bidBond', 'submissionLocation', 'qualifications',
];

export async function enrichFromDoc(t, anthropic, model, buf, mimeType) {
  const missing = PDF_FILL_FIELDS.filter((f) => !(t[f] || '').toString().trim());
  if (!missing.length) return;
  try {
    const mediaType = mimeType === 'application/pdf' ? 'application/pdf' : mimeType === DOCX_TYPE ? DOCX_TYPE : '';
    if (!mediaType) return;
    const block = await sourceBlockFor(mediaType, buf);
    const r = await anthropic.messages.create({
      model,
      max_tokens: 900,
      system:
        'You read ONE government tender document and reply with ONLY a compact JSON object. ' +
        'Allowed keys: "tenderNumber", "publishDate" (announcement/issue date, ISO 8601 date), "deadline" (last submission date/time, ISO 8601), "openingDate" (envelope opening, ISO 8601), "tenderPrice" (cost of the tender documents, e.g. "25 JOD"), ' +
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

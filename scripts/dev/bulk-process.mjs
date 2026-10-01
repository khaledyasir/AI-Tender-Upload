import 'dotenv/config';
import fs from 'fs/promises';
import fssync from 'fs';
import path from 'path';
import Anthropic from '@anthropic-ai/sdk';
import sql from 'mssql/msnodesqlv8.js';
import { getPool } from '../../server/lib/db.mjs';
import { logUsage } from '../../server/lib/usage.mjs';
import { loadRefs, applyRefs } from '../../server/lib/matching.mjs';
import {
  extractionPrompt,
  systemPrompt,
  parseTendersJson,
  salvageTenderObjects,
  normaliseTender,
  resolveEntityId,
  insertTender,
  todayISO,
} from '../../server/lib/extraction.mjs';

/*
 * Dev helper: run every image in ./tables through Claude and insert the
 * extracted tenders. Images are copied into data/<COUNTRY>/tenders/ so the
 * attachment column points at a real file. Shares the prompt / parsing / DB
 * write path with the API (lib/extraction.mjs) so it can't drift.
 */

const COUNTRY = (process.env.BULK_COUNTRY || 'JO').toUpperCase();
const anthropic = new Anthropic({ apiKey: process.env.CLAUDE_API_KEY });
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5';

async function processImage(imagePath, pool, sourceId) {
  const buffer = await fs.readFile(imagePath);
  const currentDate = todayISO();

  const countryDir = path.join(process.cwd(), 'data', COUNTRY, 'tenders');
  fssync.mkdirSync(countryDir, { recursive: true });
  const fileName = `${Date.now()}_${path.basename(imagePath)}`;
  await fs.writeFile(path.join(countryDir, fileName), buffer);
  const attachment = `/data/${COUNTRY}/tenders/${fileName}`;

  const refs = await loadRefs(pool);
  const claude = await anthropic.messages.create({
    model: CLAUDE_MODEL,
    max_tokens: 8192,
    system: [{ type: 'text', text: systemPrompt(refs), cache_control: { type: 'ephemeral' } }],
    messages: [{
      role: 'user',
      content: [
        { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: buffer.toString('base64') } },
        { type: 'text', text: extractionPrompt(currentDate, refs) },
      ],
    }],
  });
  logUsage('bulk_dev', CLAUDE_MODEL, claude.usage);
  const txt = claude.content.find((c) => c.type === 'text')?.text || '';
  const rows = parseTendersJson(txt)?.tenders || salvageTenderObjects(txt);
  if (!rows.length) throw new Error('Claude returned no tenders');

  for (const raw of rows) {
    const t = normaliseTender(raw, currentDate);
    t.country = COUNTRY;
    t.sourceId = sourceId || 0;
    t.attachment = attachment;
    t.attachmentUrls = [attachment];
    applyRefs(refs, t);
    if (!t.entityId) t.entityId = await resolveEntityId(pool, t.entityName, COUNTRY);
    await insertTender(pool, t);
    console.log(`  + ${t.tndrNameEn || t.tndrNameAr || '(untitled)'}`);
  }
}

async function main() {
  const pool = await getPool();
  const src = await pool.request().input('region', sql.NVarChar(10), COUNTRY)
    .query('SELECT TOP 1 id FROM sources WHERE region = @region ORDER BY id');
  const sourceId = src.recordset[0]?.id ?? 0;

  const tablesDir = path.join(process.cwd(), 'tables');
  const files = (await fs.readdir(tablesDir)).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
  for (const file of files) {
    console.log(`Processing ${file}`);
    try {
      await processImage(path.join(tablesDir, file), pool, sourceId);
    } catch (err) {
      console.error(`  failed: ${err.message}`);
    }
  }
  console.log('Done.');
  process.exit(0);
}

main().catch((err) => { console.error(err); process.exit(1); });

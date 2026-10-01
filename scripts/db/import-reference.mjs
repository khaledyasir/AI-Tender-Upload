// Load real sources and entities into the database.
//
//   npm run db:import <file.json>            # add / update
//   npm run db:import <file.json> --replace  # wipe existing rows first (keeps id 0)
//
// File shape:
//   {
//     "sources":  [{ "name_en": "...", "name_ar": "...", "region": "LY" }, ...],
//     "entities": [{ "name_en": "...", "name_ar": "...", "region": "LY" }, ...]
//   }
//
// Rows are matched on (name_en, region). Categories are NOT imported here — the
// taxonomy lives in shared/category-tree.json (edit that file, then restart).

import 'dotenv/config';
import { readFileSync } from 'node:fs';
import sql from 'mssql/msnodesqlv8.js';
import { getPool } from '../../server/lib/db.mjs';

const file = process.argv[2];
const replace = process.argv.includes('--replace');
if (!file || file.startsWith('--')) {
  console.error('usage: npm run db:import <file.json> [--replace]');
  process.exit(1);
}

let data;
try {
  data = JSON.parse(readFileSync(file, 'utf8'));
} catch (err) {
  console.error(`could not read ${file}: ${err.message}`);
  process.exit(1);
}

const pool = await getPool();

async function importInto(table, rows) {
  if (!Array.isArray(rows) || !rows.length) return { added: 0, updated: 0, skipped: 0 };
  // Never touch rows that carry a live TenderJo id (live_id > 0) — those are the
  // official lists (npm run db:import-live). --replace only clears the extras.
  if (replace)
    await pool.request().query(
      `DELETE FROM ${table} WHERE id <> 0 AND live_id = 0
         AND NOT EXISTS (SELECT 1 FROM tenders t WHERE t.${table === 'entities' ? 'entity_id' : 'source_id'} = ${table}.id)`,
    );

  let added = 0, updated = 0, skipped = 0;
  for (const r of rows) {
    const nameEn = String(r.name_en ?? r.nameEn ?? '').trim();
    const nameAr = String(r.name_ar ?? r.nameAr ?? '').trim();
    const region = String(r.region ?? '').toUpperCase().slice(0, 10);
    if (!nameEn && !nameAr) { skipped++; continue; }

    const hit = await pool.request()
      .input('en', sql.NVarChar(300), nameEn)
      .input('rg', sql.NVarChar(10), region)
      .query(`SELECT TOP 1 id FROM ${table} WHERE name_en = @en AND region = @rg AND id <> 0`);

    if (hit.recordset.length) {
      await pool.request()
        .input('id', sql.Int, hit.recordset[0].id)
        .input('ar', sql.NVarChar(300), nameAr)
        .query(`UPDATE ${table} SET name_ar = @ar WHERE id = @id`);
      updated++;
    } else {
      await pool.request()
        .input('en', sql.NVarChar(300), nameEn)
        .input('ar', sql.NVarChar(300), nameAr)
        .input('rg', sql.NVarChar(10), region)
        .query(`INSERT INTO ${table} (name_en, name_ar, region) VALUES (@en, @ar, @rg)`);
      added++;
    }
  }
  return { added, updated, skipped };
}

try {
  const s = await importInto('sources', data.sources);
  const e = await importInto('entities', data.entities);
  console.log(`sources:  +${s.added} added, ${s.updated} updated${s.skipped ? `, ${s.skipped} skipped` : ''}`);
  console.log(`entities: +${e.added} added, ${e.updated} updated${e.skipped ? `, ${e.skipped} skipped` : ''}`);
  if (Array.isArray(data.categories) && data.categories.length) {
    console.log('\nNote: a "categories" key was present and ignored — edit shared/category-tree.json instead.');
  }
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await pool.close().catch(() => {});
}

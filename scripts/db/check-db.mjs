// Quick schema + data sanity check.
//   npm run db:check
// Tip: run in a UTF-8 console so Arabic prints correctly, e.g. PowerShell:
//   [Console]::OutputEncoding = [Text.Encoding]::UTF8 ; npm run db:check

import 'dotenv/config';
import { getPool } from '../../server/lib/db.mjs';

const pool = await getPool();
for (const table of ['categories', 'sources', 'entities', 'ad_types', 'tender_types', 'tenders', 'tender_categories', 'watchlists', 'scrape_runs', 'scrape_url_state']) {
  try {
    const cols = await pool.request().query(
      `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME = '${table}' ORDER BY ORDINAL_POSITION`,
    );
    const cnt = await pool.request().query(`SELECT COUNT(*) AS c FROM [${table}]`);
    console.log(`\n=== ${table} (${cnt.recordset[0].c} rows) ===`);
    console.log('  columns:', cols.recordset.map((r) => r.COLUMN_NAME).join(', '));
    const sample = await pool.request().query(`SELECT TOP 2 * FROM [${table}]`);
    for (const row of sample.recordset) console.log('  ', JSON.stringify(row));
  } catch (e) {
    console.error(`  ERROR on ${table}:`, e.message);
  }
}
await pool.close().catch(() => {});

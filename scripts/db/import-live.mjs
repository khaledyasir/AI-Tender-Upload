// Re-sync the live TENDERGlobal reference lists (categories, publishers, resources,
// ad types, tender types) into the database, keeping their live IDs.
//
//   npm run db:import-live
//
// Normally NOT needed: the first API boot loads them automatically. Run it after
// refreshing shared/reference/*.json (npm run db:convert-live <new dump>).
// Idempotent upsert by live id — tenders and pending (hand-added) rows are kept.

import 'dotenv/config';
import { getPool } from '../../server/lib/db.mjs';
import { importLive } from '../../server/lib/reference-data.mjs';

const pool = await getPool();
try {
  await importLive(pool, { force: true });
  const n = async (q) => (await pool.request().query(q)).recordset[0].n;
  console.log(
    `categories ${await n('SELECT COUNT(*) n FROM categories WHERE id > 0')} · ` +
    `publishers ${await n('SELECT COUNT(*) n FROM entities WHERE live_id > 0')} live / ${await n('SELECT COUNT(*) n FROM entities WHERE id > 0 AND live_id = 0')} pending · ` +
    `resources ${await n('SELECT COUNT(*) n FROM sources WHERE live_id > 0')} live / ${await n('SELECT COUNT(*) n FROM sources WHERE id > 0 AND live_id = 0')} pending · ` +
    `ad types ${await n('SELECT COUNT(*) n FROM ad_types')} · tender types ${await n('SELECT COUNT(*) n FROM tender_types')}`,
  );
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await pool.close().catch(() => {});
}

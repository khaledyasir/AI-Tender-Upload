// Destructive rebuild: drop every table, recreate from server/lib/schema.mjs, reseed
// demo reference data from server/lib/reference-data.mjs.
//
//   npm run db:setup        (or: node scripts/db/setup.mjs)
//
// You normally DON'T need this, `npm run dev:all` creates the DB, schema and
// demo rows on first boot. Use it only to wipe and start clean.

import 'dotenv/config';
import { rawPool } from '../../server/lib/db.mjs';
import { dropAll, applySchema, applyOptionalSchema } from '../../server/lib/schema.mjs';
import { applySeed } from '../../server/lib/reference-data.mjs';

const pool = await rawPool();
try {
  await dropAll(pool);
  await applySchema(pool);
  await applyOptionalSchema(pool);
  await applySeed(pool);
  console.log('OK: schema rebuilt with demo categories, sources and entities.');
} catch (err) {
  console.error(err);
  process.exitCode = 1;
} finally {
  await pool.close().catch(() => {});
}

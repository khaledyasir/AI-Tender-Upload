// Reference rows the app needs before real data is loaded — the LIVE TENDERGlobal
// lookup lists, converted once from tenderltd.sql by scripts/db/convert-live-sql.mjs:
//
//   shared/category-tree.json       292 categories (28 parents + subs), live cat_id
//   shared/reference/publishers.json  ~7.9k publishers  -> entities (live_id = tpb_id)
//   shared/reference/resources.json   103 portals/newspapers -> sources (live_id = res_id)
//   shared/reference/ad-types.json    notice kinds (IFB, RFQ, RFP, ...) -> ad_types
//   shared/reference/tender-types.json Governmental / Private / ...      -> tender_types
//
// `applySeed` is safe on every API boot: each list is loaded only while its
// table still has no live rows, so it costs nothing after the first run.
// `importLive(pool, { force: true })` (npm run db:import-live) re-syncs them all.
//
// Existing rows are NOT thrown away: a demo/auto-created entity or source whose
// name matches a live one ADOPTS that live id in place (so tenders already
// pointing at it stay linked); old categories with ids the live list doesn't
// have are remapped to the same-named live category (else 0 = unassigned).

import { readFileSync } from 'node:fs';
import sql from 'mssql/msnodesqlv8.js';
import { normName, tokens, autoMatch, refRow, invalidateRefs } from './matching.mjs';

// shared/ sits two levels up from server/lib/
const json = (f) => JSON.parse(readFileSync(new URL(`../../shared/${f}`, import.meta.url), 'utf8'));
const cut = (s, n) => String(s ?? '').slice(0, n);
const CHUNK = 1500;

const SENTINELS = `
  IF NOT EXISTS (SELECT 1 FROM categories WHERE id = 0)
    INSERT INTO categories (id, name_en, name_ar) VALUES (0, N'Unassigned', N'غير مصنّف');
  IF NOT EXISTS (SELECT 1 FROM sources WHERE id = 0) BEGIN
    SET IDENTITY_INSERT sources ON;
    INSERT INTO sources (id, name_en, name_ar, region) VALUES (0, N'Unassigned', N'غير محدد', N'');
    SET IDENTITY_INSERT sources OFF;
  END
  IF NOT EXISTS (SELECT 1 FROM entities WHERE id = 0) BEGIN
    SET IDENTITY_INSERT entities ON;
    INSERT INTO entities (id, name_en, name_ar, region) VALUES (0, N'Unassigned', N'غير محددة', N'');
    SET IDENTITY_INSERT entities OFF;
  END
`;

const count = async (pool, q) => Number((await pool.request().query(q)).recordset[0].n);

// ── categories ─────────────────────────────────────────────────────────────
async function importCategories(pool) {
  const live = json('category-tree.json');
  const liveIds = new Set(live.map((c) => c.id));
  const byName = new Map(live.map((c) => [normName(c.nameEn), c.id]));

  const old = (await pool.request().query('SELECT id, name_en FROM categories WHERE id > 0')).recordset;
  for (const o of old) {
    if (liveIds.has(Number(o.id))) continue;
    const to = byName.get(normName(o.name_en)) || 0;
    await pool.request().input('o', sql.Int, o.id).input('n', sql.Int, to)
      .query(`UPDATE tenders SET category_id = @n WHERE category_id = @o;
              DELETE FROM tender_categories WHERE category_id = @o;
              DELETE FROM categories WHERE id = @o;`);
  }

  await pool.request()
    .input('j', sql.NVarChar(sql.MAX), JSON.stringify(live))
    .query(`
      MERGE categories AS t
      USING (SELECT * FROM OPENJSON(@j) WITH (
        id INT '$.id', nameEn NVARCHAR(200) '$.nameEn', nameAr NVARCHAR(200) '$.nameAr',
        parentId INT '$.parentId', ord INT '$.order')) s
      ON t.id = s.id
      WHEN MATCHED THEN UPDATE SET name_en = s.nameEn, name_ar = s.nameAr, parent_id = s.parentId, sort_order = s.ord
      WHEN NOT MATCHED THEN INSERT (id, name_en, name_ar, parent_id, sort_order)
        VALUES (s.id, s.nameEn, s.nameAr, s.parentId, s.ord);`);
}

// ── ad types / tender types ────────────────────────────────────────────────
async function importSimple(pool, table, rows) {
  await pool.request()
    .input('j', sql.NVarChar(sql.MAX), JSON.stringify(rows))
    .query(`
      MERGE ${table} AS t
      USING (SELECT * FROM OPENJSON(@j) WITH (id INT '$.id', nameEn NVARCHAR(255) '$.nameEn', nameAr NVARCHAR(255) '$.nameAr')) s
      ON t.id = s.id
      WHEN MATCHED THEN UPDATE SET name_en = s.nameEn, name_ar = s.nameAr
      WHEN NOT MATCHED THEN INSERT (id, name_en, name_ar) VALUES (s.id, s.nameEn, s.nameAr);`);
}

// ── publishers (entities) and resources (sources) ──────────────────────────
// `wide` = entities (has type_id + website); sources only carries the name.
async function importParties(pool, table, rows, { wide, prune }) {
  const liveRows = rows.map((r) => ({ ...refRow(r), raw: r }));

  // 1. Adopt: an existing row with no live id whose name matches a live row
  //    takes that live id (keeps every tender that points at it linked).
  const claimed = new Set();
  const pending = (await pool.request()
    .query(`SELECT id, name_en, name_ar, region FROM ${table} WHERE id > 0 AND live_id = 0`)).recordset;
  for (const p of pending) {
    const free = liveRows.filter((l) => !claimed.has(l.id));
    const hit = autoMatch(free, [p.name_en, p.name_ar], p.region);
    if (!hit) continue;
    claimed.add(hit.id);
    const req = pool.request()
      .input('id', sql.Int, p.id).input('live', sql.Int, hit.id)
      .input('en', sql.NVarChar(300), cut(hit.raw.nameEn, 300)).input('ar', sql.NVarChar(300), cut(hit.raw.nameAr, 300));
    await req.query(`UPDATE ${table} SET live_id = @live, name_en = @en, name_ar = @ar WHERE id = @id`);
  }

  // 2. Upsert everything by live id.
  for (let i = 0; i < rows.length; i += CHUNK) {
    const slice = rows.slice(i, i + CHUNK).map((r) => ({
      id: r.id, nameEn: cut(r.nameEn, 300), nameAr: cut(r.nameAr, 300),
      region: cut(r.region, 10), typeId: r.typeId || 0, website: cut(r.website, 300),
    }));
    await pool.request()
      .input('j', sql.NVarChar(sql.MAX), JSON.stringify(slice))
      .query(`
        MERGE ${table} AS t
        USING (SELECT * FROM OPENJSON(@j) WITH (
          id INT '$.id', nameEn NVARCHAR(300) '$.nameEn', nameAr NVARCHAR(300) '$.nameAr',
          region NVARCHAR(10) '$.region', typeId INT '$.typeId', website NVARCHAR(300) '$.website')) s
        ON t.live_id = s.id AND t.live_id > 0
        WHEN MATCHED THEN UPDATE SET name_en = s.nameEn, name_ar = s.nameAr, region = s.region${wide ? ', type_id = s.typeId, website = s.website' : ''}
        WHEN NOT MATCHED THEN INSERT (name_en, name_ar, region, live_id${wide ? ', type_id, website' : ''})
          VALUES (s.nameEn, s.nameAr, s.region, s.id${wide ? ', s.typeId, s.website' : ''});`);
  }

  // 3. First import only: drop leftover demo rows nothing references.
  if (prune) {
    const fk = table === 'entities' ? 'entity_id' : 'source_id';
    await pool.request().query(
      `DELETE FROM ${table} WHERE id > 0 AND live_id = 0
         AND NOT EXISTS (SELECT 1 FROM tenders t WHERE t.${fk} = ${table}.id)`);
  }
}

// ── one-time backfills for tenders saved before the live alignment ─────────
async function backfillTenders(pool) {
  // notice_type (Arabic text) -> ad_type_id
  const ad = (await pool.request().query('SELECT id, name_ar FROM ad_types')).recordset;
  const wanted = (await pool.request()
    .query(`SELECT DISTINCT notice_type FROM tenders WHERE ad_type_id = 0 AND notice_type <> ''`)).recordset;
  for (const w of wanted) {
    const key = (x) => tokens(normName(x)).join(' ');
    const hit = ad.find((a) => key(a.name_ar) === key(w.notice_type));
    if (hit)
      await pool.request().input('a', sql.Int, hit.id).input('n', sql.NVarChar(120), w.notice_type)
        .query('UPDATE tenders SET ad_type_id = @a WHERE ad_type_id = 0 AND notice_type = @n');
  }
  // Tenders extracted from an uploaded file: list that file under Attachments too
  // (older rows only had it in `attachment`).
  await pool.request().query(`
    UPDATE tenders
    SET attachment_urls = CONCAT('["', STRING_ESCAPE(attachment, 'json'), '"]')
    WHERE attachment LIKE '/data/%' AND (attachment_urls = '[]' OR attachment_urls = '')`);
  // category_id -> tender_categories (primary category becomes the first link)
  await pool.request().query(`
    INSERT INTO tender_categories (tender_id, category_id)
    SELECT t.id, t.category_id FROM tenders t
    WHERE t.category_id > 0
      AND EXISTS (SELECT 1 FROM categories c WHERE c.id = t.category_id)
      AND NOT EXISTS (SELECT 1 FROM tender_categories x WHERE x.tender_id = t.id)`);
}

export async function importLive(pool, { force = false } = {}) {
  const need = async (q) => force || (await count(pool, q)) === 0;

  if (await need(`SELECT COUNT(*) AS n FROM categories WHERE parent_id > 0`)) await importCategories(pool);
  if (await need(`SELECT COUNT(*) AS n FROM ad_types`)) await importSimple(pool, 'ad_types', json('reference/ad-types.json'));
  if (await need(`SELECT COUNT(*) AS n FROM tender_types`)) await importSimple(pool, 'tender_types', json('reference/tender-types.json'));

  const firstSources = (await count(pool, `SELECT COUNT(*) AS n FROM sources WHERE live_id > 0`)) === 0;
  if (force || firstSources) await importParties(pool, 'sources', json('reference/resources.json'), { wide: false, prune: firstSources });
  const firstEntities = (await count(pool, `SELECT COUNT(*) AS n FROM entities WHERE live_id > 0`)) === 0;
  if (force || firstEntities) await importParties(pool, 'entities', json('reference/publishers.json'), { wide: true, prune: firstEntities });

  invalidateRefs();
}

export async function applySeed(pool) {
  await pool.request().batch(SENTINELS);
  await importLive(pool);
  await backfillTenders(pool);
}

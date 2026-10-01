// Source (resource) management: the reviewer's "Pending" choice and the admin upload.
//
// A source is mandatory on every tender, but the live list can be missing one. A
// *pending* source is a row with live_id = 0: it works everywhere in the app, and when
// the live list later gets the real one an admin upload with its live_id ADOPTS the
// pending row in place, so every tender already using it is linked automatically.

import sql from 'mssql/msnodesqlv8.js';
import { loadRefs, invalidateRefs, autoMatch, refRow } from './matching.mjs';

// Countries the app works with (same list as src/lib.ts `countries`) + WW = global.
// A typo like "JOR" or "XX" must not silently create a new country.
const KNOWN_REGIONS = new Set(['WW', 'JO', 'AE', 'BH', 'SA', 'IQ', 'OM', 'SY', 'PS', 'QA', 'LB', 'LY']);
export const cleanRegion = (r) => {
  const u = String(r ?? '').trim().toUpperCase();
  const code = u === 'GLOBAL' ? 'WW' : u;
  return KNOWN_REGIONS.has(code) ? code : '';
};

const cut = (s) => String(s ?? '').trim().replace(/\s+/g, ' ').slice(0, 200);
const out = (r, created) => ({ id: r.id, name_en: r.en, name_ar: r.ar, region: r.region, live_id: r.liveId || 0, created });

async function insertSource(conn, en, ar, region, liveId) {
  const r = await conn.request()
    .input('en', sql.NVarChar(200), en).input('ar', sql.NVarChar(200), ar)
    .input('rg', sql.NVarChar(10), region).input('live', sql.Int, liveId)
    .query('INSERT INTO sources (name_en, name_ar, region, live_id) OUTPUT INSERTED.id VALUES (@en, @ar, @rg, @live)');
  return Number(r.recordset[0].id);
}

// Reviewer: create (or reuse) a pending source for a country. Never duplicates —
// a near-identical source already in that country is returned instead.
export async function addPendingSource(conn, { nameEn, nameAr, region }) {
  const en = cut(nameEn || nameAr);
  const ar = cut(nameAr || nameEn);
  const rg = cleanRegion(region);
  if (!en || !rg) throw Object.assign(new Error('A name and a known country code (e.g. JO, SA, or WW) are required'), { status: 400 });
  const refs = await loadRefs(conn);
  const hit = autoMatch(refs.resources.filter((x) => x.region === rg), [en, ar], rg);
  if (hit) return out(hit, false);
  const id = await insertSource(conn, en, ar, rg, 0);
  invalidateRefs();
  return { id, name_en: en, name_ar: ar, region: rg, live_id: 0, created: true };
}

// Admin: add / update many at once. Row: { name_en, name_ar, region, live_id? }.
//  - with live_id : update that live row, else ADOPT a same-named pending row, else add it
//  - without      : add as pending unless a near-identical source already exists
export async function importSources(conn, rows) {
  const refs = await loadRefs(conn);
  const list = [...refs.resources];
  const res = { added: 0, updated: 0, adopted: 0, exists: 0, skipped: 0, errors: [] };

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i] || {};
    const en = cut(row.name_en || row.nameEn || row.name_ar || row.nameAr);
    const ar = cut(row.name_ar || row.nameAr || row.name_en || row.nameEn);
    const rg = cleanRegion(row.region);
    const liveRaw = String(row.live_id ?? row.liveId ?? '').trim();
    const liveId = liveRaw === '' ? 0 : Number(liveRaw);
    const fail = (error) => { res.skipped++; res.errors.push({ row: i + 2, error }); }; // +2: header row, 1-based

    if (!en) { fail('missing name'); continue; }
    if (!rg) { fail(`unknown region "${row.region ?? ''}" (use JO, SA, AE, BH, IQ, OM, SY, PS, QA, LB, LY, or WW for global)`); continue; }
    if (!Number.isInteger(liveId) || liveId < 0) { fail(`bad live_id "${liveRaw}"`); continue; }

    try {
      const sameRegion = list.filter((x) => x.region === rg);
      if (liveId > 0) {
        const byLive = list.find((x) => x.liveId === liveId);
        const pend = byLive ? null : autoMatch(sameRegion.filter((x) => !x.liveId), [en, ar], rg);
        const target = byLive || pend;
        if (target) {
          await conn.request()
            .input('id', sql.Int, target.id).input('en', sql.NVarChar(200), en).input('ar', sql.NVarChar(200), ar)
            .input('rg', sql.NVarChar(10), rg).input('live', sql.Int, liveId)
            .query('UPDATE sources SET name_en = @en, name_ar = @ar, region = @rg, live_id = @live WHERE id = @id');
          Object.assign(target, refRow({ id: target.id, nameEn: en, nameAr: ar, region: rg }), { liveId });
          byLive ? res.updated++ : res.adopted++;
        } else {
          const id = await insertSource(conn, en, ar, rg, liveId);
          list.push({ ...refRow({ id, nameEn: en, nameAr: ar, region: rg }), liveId });
          res.added++;
        }
      } else {
        if (autoMatch(sameRegion, [en, ar], rg)) { res.exists++; continue; }
        const id = await insertSource(conn, en, ar, rg, 0);
        list.push({ ...refRow({ id, nameEn: en, nameAr: ar, region: rg }), liveId: 0 });
        res.added++;
      }
    } catch (err) {
      fail(err.message || 'database error');
    }
  }
  invalidateRefs();
  return res;
}

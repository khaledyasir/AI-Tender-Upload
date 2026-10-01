// End-to-end check of the live-aligned pipeline. Builds a THROWAWAY database
// (TenderJoDB_e2e, dropped afterwards), boots the real server on :3999 and exercises
// reference search, name matching, the approval gate, the export API and ack.
//   npm run e2e
import 'dotenv/config';
import sql from 'mssql/msnodesqlv8.js';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const DB = 'TenderJoDB_e2e';
const cs = (d) => `Driver={ODBC Driver 17 for SQL Server};Server=${process.env.DB_SERVER || 'localhost'};Database=${d};Trusted_Connection=yes;`;
const master = await new sql.ConnectionPool({ connectionString: cs('master') }).connect();
await master.request().batch(`IF DB_ID('${DB}') IS NOT NULL BEGIN ALTER DATABASE [${DB}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${DB}]; END`);

const KEY = 'export-key-1234567890abcdef';
const srv = spawn(process.execPath, ['server/index.mjs'], {
  env: { ...process.env, DB_NAME: DB, ADMIN_USER: 'tester', ADMIN_PASS: 'Test-pass-12345', API_PORT: '3999', EXPORT_API_KEY: KEY, CLAUDE_API_KEY: 'dummy', APPROVAL_WEBHOOK_URL: '' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
srv.stdout.on('data', (d) => (log += d));
srv.stderr.on('data', (d) => (log += d));
const base = 'http://localhost:3999';
try {
  for (let i = 0; i < 60; i++) { try { await fetch(base + '/api/me'); break; } catch { await new Promise((r) => setTimeout(r, 250)); } }
  const login = await (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'tester', password: 'Test-pass-12345' }) })).json();
  assert.ok(login.token, 'login: ' + JSON.stringify(login));
  const H = { 'content-type': 'application/json', authorization: 'Bearer ' + login.token };
  const get = async (p, h = H) => (await fetch(base + p, { headers: h })).json();
  const post = async (p, body, h = H) => { const r = await fetch(base + p, { method: 'POST', headers: h, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };

  // reference endpoints
  const ad = await get('/api/ad-types');
  assert.equal(ad.length, 20); console.log('ad types', ad.length);
  const srcs = await get('/api/sources?countryCode=JO&limit=100');
  assert.ok(srcs.length >= 10 && srcs[0].live_id > 0); console.log('JO sources', srcs.length);
  const s1 = await get('/api/entities?countryCode=JO&q=' + encodeURIComponent('جامعة اليرم'));
  assert.ok(s1.some((e) => e.name_en === 'Al Yarmouk University')); console.log('search ar ->', s1[0].name_en);
  const s2 = await get('/api/entities?countryCode=JO&q=yarmouk');
  assert.ok(s2.some((e) => e.name_en === 'Al Yarmouk University')); console.log('search en ->', s2.length);
  const s3 = await get('/api/entities?countryCode=SA&limit=5');
  assert.ok(s3.length === 5 && s3.every((e) => e.region === 'SA'));

  // save a tender (AI-shaped: publisher by name only, notice text only, cats incl. an invalid one)
  const yarmouk = s1.find((e) => e.name_en === 'Al Yarmouk University');
  const tender = {
    tenderNumber: 'T-1', tndrNameAr: 'توريد أجهزة', tndrNameEn: 'Supply of devices', country: 'JO',
    entityName: 'جامعه اليرموك', noticeType: 'استدراج عروض اسعار', publishDate: '2026-09-19', deadline: '05/10/2026',
    categoryIds: [45, 255, 999999, 45], sourceId: srcs[0].id, sourceUrl: 'https://x.test/t/1', reviewState: 'Review',
  };
  const saved = await post('/api/tenders', tender);
  assert.equal(saved.status, 201, JSON.stringify(saved));
  const id = saved.body.id;
  let rows = await get('/api/tenders?country=JO');
  let t = rows.find((r) => r.id === id);
  console.log('saved:', { entityId: t.entityId, entityLiveId: t.entityLiveId, adTypeId: t.adTypeId, categoryIds: t.categoryIds, categoryId: t.categoryId });
  assert.equal(t.entityId, yarmouk.id, 'publisher auto-matched by normalised name');
  assert.ok(t.entityLiveId > 0);
  assert.ok(t.adTypeId > 0, 'ad type derived from notice text');
  assert.deepEqual(t.categoryIds, [45, 255], 'invalid + duplicate categories dropped, order kept');

  // approval gate
  const bad = await post('/api/tenders', { ...t, id, adTypeId: 0, noticeType: '', reviewState: 'Approved', deadline: 'N/A', categoryIds: [] });
  assert.equal(bad.status, 400); console.log('gate ->', bad.body.error);
  assert.ok(bad.body.missing.includes('deadline') && bad.body.missing.includes('categoryIds'));
  const ok = await post('/api/tenders', { ...t, id, reviewState: 'Approved' });
  assert.equal(ok.status, 200, JSON.stringify(ok));

  // export: key auth, payload, ack, pending semantics
  assert.equal((await fetch(base + '/api/export/tenders')).status, 401);
  assert.equal((await fetch(base + '/api/export/tenders', { headers: { 'x-api-key': 'wrong-key-wrong-key-1' } })).status, 401);
  const K = { 'x-api-key': KEY, 'content-type': 'application/json' };
  const ex = await get('/api/export/tenders', K);
  assert.equal(ex.count, 1, JSON.stringify(ex));
  const p = ex.tenders[0];
  console.log('export payload:', JSON.stringify(p));
  assert.equal(p.tender_id, id); assert.equal(p.publisher_id, yarmouk.live_id);
  assert.equal(p.deadline_date, '2026-10-05'); assert.deepEqual(p.category_ids, [45, 255]);
  assert.ok(p.resource_id > 0 && p.ad_type_id > 0 && p.country_id === 77 && p.country_code === 'jo');
  const ack = await post('/api/export/ack', { items: [{ tender_id: id, live_tender_id: 555 }] }, K);
  assert.equal(ack.body.acknowledged, 1);
  assert.equal((await get('/api/export/tenders', K)).count, 0, 'acknowledged -> no longer pending');
  const all = await get('/api/export/tenders?all=1', K);
  assert.equal(all.tenders[0].live_tender_id, 555);
  await post('/api/tenders', { ...t, id, reviewState: 'Approved', tenderNumber: 'T-1b' });
  assert.equal((await get('/api/export/tenders', K)).count, 1, 'edited after export -> pending again');

  // unknown publisher -> pending row, reused (not duplicated) on a second save
  const a = await post('/api/tenders', { ...tender, tenderNumber: 'T-2', entityName: 'Zzyzx Unknown Holdings' });
  const b = await post('/api/tenders', { ...tender, tenderNumber: 'T-3', entityName: 'ZZYZX  unknown holdings' });
  rows = await get('/api/tenders?country=JO');
  const ta = rows.find((r) => r.id === a.body.id), tb = rows.find((r) => r.id === b.body.id);
  assert.ok(ta.entityId > 0 && ta.entityLiveId === 0 && ta.entityId === tb.entityId, 'pending publisher created once');
  // ── pending sources + admin upload ────────────────────────────────────────
  const pend = await post('/api/sources', { name_en: 'Pending', name_ar: 'معلّق', region: 'JO' });
  assert.equal(pend.status, 201); assert.equal(pend.body.live_id, 0); assert.equal(pend.body.created, true);
  const again = await post('/api/sources', { name_en: 'pending', name_ar: 'معلق', region: 'JO' });
  assert.equal(again.body.id, pend.body.id); assert.equal(again.body.created, false, 'pending source reused, not duplicated');
  assert.equal((await post('/api/sources', { name_en: 'x', region: 'Jordan' })).status, 400);
  const pendingList = await get('/api/sources?pending=1&limit=50');
  assert.ok(pendingList.some((s) => s.id === pend.body.id) && pendingList.every((s) => !s.live_id));

  // a tender on a pending source: approvable, but held back from the handoff
  const onPending = await post('/api/tenders', { ...tender, tenderNumber: 'P-1', sourceId: pend.body.id, reviewState: 'Approved' });
  assert.equal(onPending.status, 201, JSON.stringify(onPending));
  const held = await get('/api/export/tenders', K);
  assert.ok(held.skipped.some((s) => s.tender_id === onPending.body.id && s.problems.includes('sourcePending')), 'pending source held back');

  // admin CSV: adopt the pending source (live id), add a new pending one, reject a bad row
  const imp = await post('/api/sources/import', { csv: 'name_en,name_ar,region,live_id\nPending,معلّق,JO,9999\nNew Daily,يومية جديدة,SA,\nBad,,XX,\n' });
  assert.equal(imp.status, 200, JSON.stringify(imp));
  assert.equal(imp.body.adopted, 1); assert.equal(imp.body.added, 1); assert.equal(imp.body.skipped, 1);
  assert.equal(imp.body.errors[0].row, 4);
  const released = await get('/api/export/tenders', K);
  const rel = released.tenders.find((x) => x.tender_id === onPending.body.id);
  assert.ok(rel && rel.resource_id === 9999, 'adopting the pending source releases its tenders');
  assert.equal((await post('/api/sources/import', { csv: 'name_en,region\nNew Daily,SA' })).body.exists, 1, 're-upload does not duplicate');

  // only admins may upload; editors may still add a pending source
  const mk = await post('/api/users', { username: 'editor1', password: 'Editor-pass-123', role: 'editor' });
  assert.ok(mk.status < 300, JSON.stringify(mk));
  const el = await (await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'editor1', password: 'Editor-pass-123' }) })).json();
  const EH = { 'content-type': 'application/json', authorization: 'Bearer ' + el.token };
  assert.equal((await post('/api/sources/import', { csv: 'name_en,region\nZ,JO' }, EH)).status, 403);
  assert.equal((await post('/api/sources', { name_en: 'Editor Pending', region: 'QA' }, EH)).status, 201);
  // ── passwords: self-service change + admin reset ─────────────────────────
  const loginAs = async (u, p) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: u, password: p }) }); return { status: r.status, body: await r.json() }; };
  const meStatus = async (token) => (await fetch(base + '/api/me', { headers: { authorization: 'Bearer ' + token } })).status;
  const other = await loginAs('editor1', 'Editor-pass-123'); // a second "device"
  assert.equal((await post('/api/me/password', { currentPassword: 'wrong-wrong-1', newPassword: 'Editor-new-pass-9' }, EH)).status, 400, 'wrong current password');
  assert.equal((await post('/api/me/password', { currentPassword: 'Editor-pass-123', newPassword: 'short' }, EH)).status, 400, 'too short');
  assert.equal((await post('/api/me/password', { currentPassword: 'Editor-pass-123', newPassword: 'Editor-pass-123' }, EH)).status, 400, 'same as current');
  assert.equal((await post('/api/me/password', { currentPassword: 'Editor-pass-123', newPassword: 'Editor-new-pass-9' }, EH)).status, 200);
  assert.equal((await loginAs('editor1', 'Editor-pass-123')).status, 401, 'old password no longer works');
  assert.equal((await loginAs('editor1', 'Editor-new-pass-9')).status, 200, 'new password works');
  assert.equal(await meStatus(other.body.token), 401, 'other devices are signed out');
  assert.equal(await meStatus(el.token), 200, 'the session that changed it stays signed in');

  const edUser = (await get('/api/users')).find((u) => u.username === 'editor1');
  const patchUser = (id, body, h) => fetch(base + '/api/users/' + id, { method: 'PATCH', headers: h, body: JSON.stringify(body) });
  assert.equal((await patchUser(edUser.id, { password: 'Reset-by-admin-1' }, EH)).status, 403, 'an editor cannot reset passwords');
  assert.equal((await patchUser(edUser.id, { password: 'short' }, H)).status, 400, 'admin reset: too short');
  assert.equal((await patchUser(edUser.id, { password: 'Reset-by-admin-1' }, H)).status, 200);
  assert.equal(await meStatus(el.token), 401, 'a reset signs the user out everywhere');
  assert.equal((await loginAs('editor1', 'Editor-new-pass-9')).status, 401);
  assert.equal((await loginAs('editor1', 'Reset-by-admin-1')).status, 200);
  // an admin cannot delete their own account, and deactivating a user cuts their sessions
  const meRow = (await get('/api/users')).find((u) => u.username === 'tester');
  const del = await fetch(base + '/api/users/' + meRow.id, { method: 'DELETE', headers: H });
  assert.equal(del.status, 400, 'cannot delete your own account');
  const live = await loginAs('editor1', 'Reset-by-admin-1');
  assert.equal((await patchUser(edUser.id, { active: false }, H)).status, 200);
  assert.equal(await meStatus(live.body.token), 401, 'deactivating signs the user out');
  assert.equal((await loginAs('editor1', 'Reset-by-admin-1')).status, 401, 'a deactivated user cannot log in');
  console.log('ALL E2E CHECKS PASSED');
} catch (e) {
  console.error('E2E FAILED:', e.message);
  console.error(log.split('\n').slice(-25).join('\n'));
  process.exitCode = 1;
} finally {
  srv.kill();
  await new Promise((r) => setTimeout(r, 500));
  await master.request().batch(`IF DB_ID('${DB}') IS NOT NULL BEGIN ALTER DATABASE [${DB}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [${DB}]; END`).catch(() => {});
  await master.close();
}

import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanSettings, defaultSettings, LIMITS } from '../server/lib/settings.mjs';
import { Semaphore, KeyedLimiter, sleep } from '../server/lib/limiter.mjs';

test('cleanSettings: whole numbers inside the allowed range, unknown keys and junk ignored', () => {
  assert.deepEqual(cleanSettings({ maxParallelLinks: '6', maxPerHost: 99, claudeConcurrency: 0, evil: 1 }), { maxParallelLinks: 6, maxPerHost: LIMITS.maxPerHost.max, claudeConcurrency: 1 });
  assert.deepEqual(cleanSettings({ maxParallelLinks: 'abc', maxPerHost: null }), {});
  assert.deepEqual(cleanSettings(undefined), {});
  assert.equal(cleanSettings({ maxParallelLinks: 3.6 }).maxParallelLinks, 4);
});

test('defaultSettings: every limit present and inside its range', () => {
  const d = defaultSettings();
  for (const [k, def] of Object.entries(LIMITS)) assert.ok(d[k] >= def.min && d[k] <= def.max, k);
});

test('Semaphore.setMax: raising it starts waiting jobs now, lowering it holds new ones back', async () => {
  const s = new Semaphore(1);
  const r1 = await s.acquire();
  let started = 0;
  const w = [s.acquire().then((r) => { started++; return r; }), s.acquire().then((r) => { started++; return r; })];
  await sleep(5);
  assert.equal(started, 0);
  s.setMax(3);
  await sleep(5);
  assert.equal(started, 2);
  r1(); (await w[0])(); (await w[1])();
  s.setMax(1);
  const a = await s.acquire();
  let b = false;
  const pb = s.acquire().then((r) => { b = true; return r; });
  await sleep(5);
  assert.equal(b, false);
  a(); (await pb)();
});

test('KeyedLimiter.setMax reaches limiters that already exist', async () => {
  const k = new KeyedLimiter(1);
  const a = await k.acquire('x.com');
  let got = false;
  const p2 = k.acquire('x.com').then((r) => { got = true; return r; });
  await sleep(5);
  assert.equal(got, false);
  k.setMax(2);
  await sleep(5);
  assert.equal(got, true);
  a(); (await p2)();
});

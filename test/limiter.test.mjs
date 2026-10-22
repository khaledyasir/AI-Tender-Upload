import test from 'node:test';
import assert from 'node:assert/strict';
import { Semaphore, KeyedLimiter, hostOf, isTransient, sleep } from '../server/lib/limiter.mjs';

test('Semaphore: never more than max at once, everyone gets a turn, in order', async () => {
  const s = new Semaphore(2);
  let now = 0, peak = 0;
  const order = [];
  await Promise.all([1, 2, 3, 4, 5].map((n) => s.run(async () => {
    now++; peak = Math.max(peak, now); order.push(n);
    await sleep(15);
    now--;
  })));
  assert.equal(peak, 2);
  assert.deepEqual(order, [1, 2, 3, 4, 5]);
});

test('Semaphore: aborting while waiting frees the place in line and never takes a slot', async () => {
  const s = new Semaphore(1);
  const hold = await s.acquire();
  const ac = new AbortController();
  const waiting = s.acquire(ac.signal);
  ac.abort();
  await assert.rejects(waiting, /aborted/);
  assert.equal(s.waiting, 0);
  hold();
  const again = await s.acquire(); // the aborted waiter did not steal the slot
  again();
  assert.equal(s.active, 0);
});

test('KeyedLimiter: limits per website, different websites do not wait for each other', async () => {
  const k = new KeyedLimiter(1);
  const a1 = await k.acquire('a.com');
  const b1 = await k.acquire('b.com'); // different key: immediate
  let got = false;
  const a2 = k.acquire('a.com').then((r) => { got = true; return r; });
  await sleep(10);
  assert.equal(got, false);
  a1();
  (await a2)();
  b1();
  assert.equal(k.map.size, 0);
});

test('hostOf / isTransient', () => {
  assert.equal(hostOf('https://www.Example.com/a/b'), 'example.com');
  assert.equal(hostOf('https://rmc.jaf.mil.jo/'), 'jaf.mil.jo');
  assert.equal(hostOf('https://jafdop.jaf.mil.jo/x'), 'jaf.mil.jo');
  assert.equal(hostOf('http://www.cdd.gov.jo/tender.aspx'), 'cdd.gov.jo');
  assert.equal(hostOf('https://tenders.example.org.sa/'), 'example.org.sa');
  assert.equal(isTransient('Page.goto: Timeout 45000ms exceeded'), true);
  assert.equal(isTransient('The website took too long to answer. Try again later.'), true);
  assert.equal(isTransient('This page does not exist any more. The link is dead or the tender was removed.'), false);
  assert.equal(isTransient('The website refused our visit. It may need a login or block automatic readers.'), false);
});

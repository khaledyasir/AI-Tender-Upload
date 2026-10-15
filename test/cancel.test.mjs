import test from 'node:test';
import assert from 'node:assert/strict';
import { closeOnAbort } from '../server/extract-url.mjs';

// A stand-in for a Playwright BrowserContext: records close() and lets the code subscribe to its 'close' event.
const fakeContext = () => {
  const handlers = [];
  return {
    closed: 0,
    on(ev, fn) { if (ev === 'close') handlers.push(fn); },
    async close() { this.closed++; handlers.forEach((h) => h()); },
  };
};

test('closeOnAbort closes the browser context as soon as the request is cancelled', async () => {
  const ctx = fakeContext();
  const ac = new AbortController();
  closeOnAbort(ctx, ac.signal);
  assert.equal(ctx.closed, 0);
  ac.abort();
  assert.equal(ctx.closed, 1);
});

test('closeOnAbort closes immediately when the request was already cancelled', () => {
  const ctx = fakeContext();
  const ac = new AbortController();
  ac.abort();
  closeOnAbort(ctx, ac.signal);
  assert.equal(ctx.closed, 1);
});

test('closeOnAbort is a no-op without a signal, and stops listening once the context has closed on its own', async () => {
  const a = fakeContext();
  closeOnAbort(a, undefined);
  assert.equal(a.closed, 0);
  const b = fakeContext();
  const ac = new AbortController();
  closeOnAbort(b, ac.signal);
  await b.close(); // finished normally
  ac.abort(); // a later abort must not close it a second time
  assert.equal(b.closed, 1);
});

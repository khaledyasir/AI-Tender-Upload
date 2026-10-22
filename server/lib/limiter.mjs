// Guard rails that keep many links running at once from hurting each other or the machine:
//  - Semaphore / KeyedLimiter: never more than N at a time (overall, and per website), the rest wait their turn
//  - waitForMemory: do not open another browser page while the machine is nearly out of memory
//  - isTransient: tell "the site / network / AI was busy" (worth another try) from a real answer
import os from 'node:os';

const abortError = () => Object.assign(new Error('aborted'), { name: 'AbortError' });

export class Semaphore {
  constructor(max) { this.max = Math.max(1, max | 0); this.active = 0; this.waiters = []; }
  get waiting() { return this.waiters.length; }
  /** Change the limit while running: more room lets waiting jobs start now; less applies as running ones finish. */
  setMax(n) { this.max = Math.max(1, n | 0); this.#next(); }
  /** Resolves with a release() once a slot is free; rejects (and frees the place in line) if `signal` aborts first. */
  acquire(signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(abortError());
      const grant = () => {
        this.active++;
        let done = false;
        resolve(() => { if (done) return; done = true; this.active--; this.#next(); });
      };
      if (this.active < this.max) return grant();
      const w = { grant };
      this.waiters.push(w);
      signal?.addEventListener('abort', () => {
        const i = this.waiters.indexOf(w);
        if (i >= 0) { this.waiters.splice(i, 1); reject(abortError()); }
      }, { once: true });
    });
  }
  #next() {
    while (this.active < this.max && this.waiters.length) this.waiters.shift().grant();
  }
  async run(fn, signal) {
    const release = await this.acquire(signal);
    try { return await fn(); } finally { release(); }
  }
}

/** One Semaphore per key (e.g. per website), created on demand and dropped when idle. */
export class KeyedLimiter {
  constructor(max) { this.max = max; this.map = new Map(); }
  setMax(n) { this.max = Math.max(1, n | 0); for (const sem of this.map.values()) sem.setMax(this.max); }
  async acquire(key, signal) {
    let s = this.map.get(key);
    if (!s) { s = new Semaphore(this.max); this.map.set(key, s); }
    const release = await s.acquire(signal);
    return () => {
      release();
      if (!s.active && !s.waiting && this.map.get(key) === s) this.map.delete(key);
    };
  }
}

// "Same website" means the same registered domain, so jrms.jaf.mil.jo, rmc.jaf.mil.jo and jafdop.jaf.mil.jo (one server
// behind several names) share one limit. Country-style domains (gov.jo, mil.jo, com.sa ...) keep one more label.
const SECOND_LEVEL = new Set(['gov', 'mil', 'com', 'org', 'net', 'edu', 'co', 'ac', 'sch', 'or']);
export const hostOf = (url) => {
  try {
    const labels = new URL(url).hostname.toLowerCase().split('.');
    if (labels.length <= 2) return labels.join('.');
    const keep = SECOND_LEVEL.has(labels[labels.length - 2]) ? 3 : 2;
    return labels.slice(-keep).join('.');
  } catch { return 'unknown'; }
};

/** Wait (at most `maxWaitMs`) until `minMb` of RAM is free. A busy database server keeps free RAM low, so this is a gentle brake, never a long stall. */
export async function waitForMemory(signal, minMb = 250, maxWaitMs = 15_000) {
  const until = Date.now() + maxWaitMs;
  while (os.freemem() < minMb * 1024 * 1024 && Date.now() < until) {
    if (signal?.aborted) throw abortError();
    await new Promise((r) => setTimeout(r, 1000));
  }
}

export const sleep = (ms, signal) => new Promise((resolve, reject) => {
  if (signal?.aborted) return reject(abortError());
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(abortError()); }, { once: true });
});

/** A failure that is about load or a passing glitch (slow page, reset connection, busy site or AI), so trying again can work. */
export const isTransient = (msg) =>
  /timeout|timed out|took too long|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|socket hang up|ERR_CONNECTION|ERR_TIMED_OUT|ERR_NETWORK|refused to connect|itself is having problems|asking too often|AI service is busy|(429|500|502|503|504|529)|overloaded|rate.?limit|Target (page|closed)|browser has been closed|Navigation failed/i
    .test(String(msg || ''));

import test from 'node:test';
import assert from 'node:assert/strict';
import { registerJob, finishJob, cancelJob, activeJobCount } from '../server/lib/active-jobs.mjs';

test('cancelJob aborts a registered job once, and reports whether there was one', () => {
  const ac = new AbortController();
  registerJob('job-1', ac);
  assert.equal(activeJobCount(), 1);
  assert.equal(cancelJob('job-1'), true);
  assert.equal(ac.signal.aborted, true);
  assert.equal(cancelJob('job-1'), false); // already gone
  assert.equal(activeJobCount(), 0);
});

test('a finished job can no longer be cancelled; unknown / empty ids are harmless', () => {
  const ac = new AbortController();
  registerJob('job-2', ac);
  finishJob('job-2');
  assert.equal(cancelJob('job-2'), false);
  assert.equal(ac.signal.aborted, false);
  assert.equal(cancelJob('nope'), false);
  assert.equal(cancelJob(undefined), false);
  registerJob('', new AbortController()); // ignored
  assert.equal(activeJobCount(), 0);
});

test('the registry cannot grow without bound', () => {
  for (let i = 0; i < 700; i++) registerJob(`flood-${i}`, new AbortController());
  assert.ok(activeJobCount() <= 500);
  for (let i = 0; i < 700; i++) finishJob(`flood-${i}`);
  assert.equal(activeJobCount(), 0);
});

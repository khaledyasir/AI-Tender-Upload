import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOptionalSchema, retryOptionalSchema, hasFlags, hasRunLog, optionalSchemaError } from '../server/lib/schema.mjs';

const fakePool = (fail) => ({ request: () => ({ batch: async () => { if (fail.on) throw new Error('CREATE TABLE permission denied'); } }) });

test('optional schema: a refused account turns the features off, and they come on by themselves once the SQL has been run', async () => {
  const fail = { on: true };
  const pool = fakePool(fail);
  await applyOptionalSchema(pool); // must not throw: startup and login depend on it
  assert.equal(hasFlags(), false);
  assert.equal(hasRunLog(), false);
  assert.match(optionalSchemaError(), /permission denied/);
  await retryOptionalSchema(pool, 0); // owner has not run the SQL yet: still off
  assert.equal(hasFlags(), false);
  fail.on = false; // the owner ran the SQL: the (idempotent) batches now pass
  await retryOptionalSchema(pool, 0);
  assert.equal(hasFlags(), true);
  assert.equal(hasRunLog(), true);
  assert.equal(optionalSchemaError(), '');
});

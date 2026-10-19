import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCountries, cleanCountries, allowedCountries, mayUseCountry } from '../server/lib/user-auth.mjs';

test('country lists: parsed, upper-cased, de-duplicated, junk dropped', () => {
  assert.deepEqual(parseCountries('jo, PS,jo,,XYZ,1'), ['JO', 'PS']);
  assert.deepEqual(cleanCountries(['jo', 'ps', 'bad!']), ['JO', 'PS']);
  assert.deepEqual(cleanCountries(undefined), []);
});

test('country access: empty list = everything, admins never limited, others only their list', () => {
  assert.equal(mayUseCountry({ role: 'viewer', countries: [] }, 'SA'), true);
  assert.equal(mayUseCountry({ role: 'editor', countries: ['JO', 'PS'] }, 'ps'), true);
  assert.equal(mayUseCountry({ role: 'editor', countries: ['JO', 'PS'] }, 'SA'), false);
  assert.equal(mayUseCountry({ role: 'admin', countries: ['JO'] }, 'SA'), true);
  assert.deepEqual(allowedCountries({ role: 'admin', countries: ['JO'] }), []);
});

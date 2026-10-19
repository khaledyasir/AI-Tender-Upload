import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTitle } from '../src/lib.ts';

test('cleanTitle: title case, small words, acronyms, spacing', () => {
  assert.equal(cleanTitle('  supply of  office furniture for the ministry '), 'Supply of Office Furniture for the Ministry');
  assert.equal(cleanTitle('CONSTRUCTION OF SECURITY FACILITIES PROJECT IN JIZA'), 'Construction of Security Facilities Project in Jiza');
  assert.equal(cleanTitle('RFQ for IT equipment in UAE'), 'RFQ for IT Equipment in UAE');
  assert.equal(cleanTitle('rehabilitation of road: phase 2'), 'Rehabilitation of Road: Phase 2');
  assert.equal(cleanTitle('MAINTENANCE OF HVAC SYSTEMS'), 'Maintenance of HVAC Systems');
  assert.equal(cleanTitle('iPhone supply'), 'iPhone Supply');
});

test('cleanTitle: Arabic only gets its spacing tidied', () => {
  assert.equal(cleanTitle('  تنفيذ   مشروع  منشآت  امنية  ,  الجيزة '), 'تنفيذ مشروع منشآت امنية, الجيزة');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv } from '../server/lib/csv.mjs';

test('parseCsv: header aliases, BOM, quotes, Arabic', () => {
  const { rows, error } = parseCsv('﻿Res_English_Name,res_name,Country_Code,res_id\r\n"Daily ""Star"", The",النجمة,jo,77\r\nOther,آخر,SA,\r\n');
  assert.equal(error, undefined);
  assert.deepEqual(rows[0], { name_en: 'Daily "Star", The', name_ar: 'النجمة', region: 'jo', live_id: '77' });
  assert.deepEqual(rows[1], { name_en: 'Other', name_ar: 'آخر', region: 'SA', live_id: '' });
});

test('parseCsv: semicolon / tab delimiters, newline inside quotes, blank lines skipped', () => {
  assert.equal(parseCsv('name_en;region\nA;JO\n\nB;QA').rows.length, 2);
  assert.equal(parseCsv('name_en\tname_ar\tregion\nA\tب\tJO').rows[0].name_ar, 'ب');
  assert.equal(parseCsv('name_en,region\n"Line1\nLine2",JO').rows[0].name_en, 'Line1\nLine2');
});

test('parseCsv: clear errors for a bad file', () => {
  assert.match(parseCsv('name_en\nA').error, /region/);
  assert.match(parseCsv('region\nJO').error, /name/);
  assert.match(parseCsv('name_en,region').error, /header row/);
});

// Tiny CSV reader for the admin "upload sources" file. Handles a UTF-8 BOM (Excel's
// "CSV UTF-8"), comma / semicolon / tab delimiters, quoted cells with "" escapes
// and newlines inside quotes. Header names are forgiving (see ALIASES).

const ALIASES = {
  name_en: ['nameen', 'english', 'englishname', 'resenglishname', 'sourcenameen', 'nameenglish'],
  name_ar: ['namear', 'arabic', 'arabicname', 'resname', 'sourcenamear', 'namearabic'],
  region: ['region', 'country', 'countrycode', 'cc'],
  live_id: ['liveid', 'id', 'resid', 'liveresid'],
};
const KEY_OF = Object.fromEntries(Object.entries(ALIASES).flatMap(([k, v]) => v.map((a) => [a, k])));
const stripKey = (h) => String(h ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

function splitRows(text, delim) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((x) => x.trim() !== '')) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}

// -> { rows: [{ name_en, name_ar, region, live_id }], error? }
export function parseCsv(input) {
  const text = String(input ?? '').replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const count = (d) => firstLine.split(d).length - 1;
  const delim = [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
  const grid = splitRows(text, delim);
  if (grid.length < 2) return { rows: [], error: 'The file needs a header row and at least one data row.' };

  const cols = grid[0].map((h) => KEY_OF[stripKey(h)] || '');
  if (!cols.includes('region')) return { rows: [], error: 'Missing a "region" (country code) column.' };
  if (!cols.includes('name_en') && !cols.includes('name_ar'))
    return { rows: [], error: 'Missing a name column (name_en and/or name_ar).' };

  const rows = grid.slice(1).map((cells) => {
    const o = { name_en: '', name_ar: '', region: '', live_id: '' };
    cols.forEach((k, i) => { if (k) o[k] = (cells[i] ?? '').trim(); });
    return o;
  });
  return { rows };
}

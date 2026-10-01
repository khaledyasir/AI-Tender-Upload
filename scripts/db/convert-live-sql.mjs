// One-off converter: the live TENDERGlobal lookup dump (tenderltd.sql, UTF-16
// SQL Server script) -> the JSON reference files the app seeds from.
//
//   npm run db:convert-live reference-source/tenderltd.sql
//
// Writes shared/category-tree.json and shared/reference/{publishers,resources,
// ad-types,tender-types}.json. Live IDs are kept verbatim — they are the keys
// the TenderJo site uses when approved tenders are crossed over.

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const file = process.argv[2];
if (!file) { console.error('usage: npm run db:convert-live <file.sql>'); process.exit(1); }

const raw = readFileSync(file);
const text = (raw[0] === 0xff && raw[1] === 0xfe ? raw.toString('utf16le') : raw.toString('utf8')).replace(/^﻿/, '');

// Parse every `INSERT [dbo].[T] ([c1],[c2]) VALUES (v1, v2, ...)` into objects.
// Values: N'..' (with '' escapes), CAST(N'..' AS DateTime), numbers, NULL.
function rowsOf(table) {
  const head = new RegExp(`INSERT \\[dbo\\]\\.\\[${table}\\] \\(([^)]*)\\) VALUES \\(`, 'g');
  const out = [];
  let m;
  while ((m = head.exec(text))) {
    const cols = m[1].split(',').map((c) => c.trim().replace(/^\[|\]$/g, ''));
    let i = head.lastIndex;
    const vals = [];
    while (vals.length < cols.length) {
      while (text[i] === ' ' || text[i] === ',') i++;
      if (text[i] === 'N' && text[i + 1] === "'") {
        i += 2;
        let s = '';
        for (;;) {
          if (text[i] === "'" && text[i + 1] === "'") { s += "'"; i += 2; }
          else if (text[i] === "'") { i++; break; }
          else s += text[i++];
        }
        vals.push(s);
      } else if (text.startsWith('CAST(', i)) {
        let depth = 0;
        const start = i;
        for (; i < text.length; i++) {
          if (text[i] === '(') depth++;
          else if (text[i] === ')' && --depth === 0) { i++; break; }
        }
        vals.push(text.slice(start, i));
      } else {
        const start = i;
        while (i < text.length && text[i] !== ',' && text[i] !== ')') i++;
        const tok = text.slice(start, i).trim();
        vals.push(tok === 'NULL' ? null : Number(tok));
      }
    }
    out.push(Object.fromEntries(cols.map((c, k) => [c, vals[k]])));
    head.lastIndex = i;
  }
  return out;
}

const s = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const cc = (v) => { const c = s(v).toUpperCase(); return c === 'GLOBAL' ? '' : c; };

const categories = rowsOf('CMS_Category').map((r) => ({
  id: r.cat_id,
  nameEn: s(r.cat_English_name),
  nameAr: s(r.cat_Name),
  parentId: r.cat_ParentID || 0,
  order: r.cat_order || 0,
}));
const publishers = rowsOf('CMS_tender_publisher').map((r) => ({
  id: r.tpb_id,
  nameAr: s(r.tpb_company_name),
  nameEn: s(r.tpb_company_name_en),
  region: cc(r.Country_Code),
  typeId: r.tpb_ttp_id || 0,
  website: s(r.tpb_website),
}));
const resources = rowsOf('CMS_TenderResourceName').map((r) => ({
  id: r.res_id, nameAr: s(r.res_name), nameEn: s(r.res_english_name), region: cc(r.Country_Code),
}));
const adTypes = rowsOf('CMS_Tender_Ad_Type').map((r) => ({ id: r.typ_id, nameEn: s(r.typ_name_en), nameAr: s(r.typ_name_ar) }));
const tenderTypes = rowsOf('CMS_Tender_Type').map((r) => ({ id: r.ttp_id, nameEn: s(r.ttp_english_name), nameAr: s(r.ttp_name) }));

mkdirSync('shared/reference', { recursive: true });
const dump = (f, v) => writeFileSync(f, JSON.stringify(v));
dump('shared/category-tree.json', categories);
dump('shared/reference/publishers.json', publishers);
dump('shared/reference/resources.json', resources);
dump('shared/reference/ad-types.json', adTypes);
dump('shared/reference/tender-types.json', tenderTypes);

console.log(`categories ${categories.length} · publishers ${publishers.length} · resources ${resources.length} · ad types ${adTypes.length} · tender types ${tenderTypes.length}`);
const orphan = categories.filter((c) => c.parentId && !categories.some((p) => p.id === c.parentId));
console.log(`orphan sub-categories: ${orphan.length}; publishers without any name: ${publishers.filter((p) => !p.nameAr && !p.nameEn).length}`);

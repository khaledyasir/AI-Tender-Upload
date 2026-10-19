import { readFileSync } from 'node:fs';

// The "Miscellaneous" sector (id 22) and everything under it is not a real answer for a published tender.
// It is never saved or assigned, so the tender simply shows "category" as a missing field to fill in.
const rows = JSON.parse(readFileSync(new URL('../../shared/category-tree.json', import.meta.url), 'utf8'));
const MISC = new Set(rows.filter((r) => r.id === 22 || r.parentId === 22).map((r) => r.id));
export const isMiscCategory = (id) => MISC.has(Number(id));

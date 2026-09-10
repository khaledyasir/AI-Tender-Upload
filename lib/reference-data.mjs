// Reference rows the app needs before real data is loaded:
//   - categories: the full TenderJo taxonomy (28 parents + 261 sub-categories),
//     built from lib/category-tree.json — the SAME file the dashboard's category
//     picker reads, so the two can never drift and every category_id a tender
//     can carry exists as an FK target.
//   - sources / entities: a small demo set per country. Replace these with the
//     real lists via `npm run db:import <file.json>` (scripts/import-reference.mjs).
//
// `applySeed` is safe on every API boot: categories top-up any missing id,
// sources/entities only fill a table that is still empty.

import categoryRows from './category-tree.json' with { type: 'json' };

const q = (s) => `N'${String(s).replace(/'/g, "''")}'`;
const CATEGORY_VALUES = [
  `(0, N'Unassigned', N'غير مصنّف')`,
  ...categoryRows.map((r) => `(${r.id}, ${q(r.nameEn)}, ${q(r.nameAr)})`),
].join(',\n    ');

// Insert only the ids not already present — adds new taxonomy rows to an
// existing DB without disturbing anything.
const CATEGORIES = `
  INSERT INTO categories (id, name_en, name_ar)
  SELECT v.id, v.en, v.ar
  FROM (VALUES
    ${CATEGORY_VALUES}
  ) v(id, en, ar)
  WHERE NOT EXISTS (SELECT 1 FROM categories c WHERE c.id = v.id);
`;

const SOURCES = `
  SET IDENTITY_INSERT sources ON;
  INSERT INTO sources (id, name_en, name_ar, region) VALUES (0, N'Unassigned', N'غير محدد', N'');
  SET IDENTITY_INSERT sources OFF;
  INSERT INTO sources (name_en, name_ar, region) VALUES
  (N'Al Rai Newspaper', N'جريدة الرأي', N'JO'),
  (N'Ad Dustour Newspaper', N'جريدة الدستور', N'JO'),
  (N'Al Ghad Newspaper', N'جريدة الغد', N'JO'),
  (N'Jordan Government Tenders Directorate', N'دائرة العطاءات الحكومية', N'JO'),
  (N'JoPACC Portal', N'المنصة الوطنية للمشتريات', N'JO'),
  (N'JAF Directorate of Defense Procurement', N'مديرية المشتريات الدفاعية - القوات المسلحة الأردنية', N'JO'),
  (N'Al al-Bayt University', N'جامعة آل البيت', N'JO'),
  (N'University of Jordan', N'الجامعة الأردنية', N'JO'),
  (N'Jordan University of Science and Technology', N'جامعة العلوم والتكنولوجيا الأردنية', N'JO'),
  (N'Greater Amman Municipality', N'أمانة عمّان الكبرى', N'JO'),
  (N'Etimad Platform', N'منصة اعتماد', N'SA'),
  (N'Saudi Gazette', N'سعودي جازيت', N'SA'),
  (N'Okaz Newspaper', N'صحيفة عكاظ', N'SA'),
  (N'Abu Dhabi Tenders Portal', N'بوابة مناقصات أبوظبي', N'AE'),
  (N'Gulf News', N'جلف نيوز', N'AE');
`;

const ENTITIES = `
  SET IDENTITY_INSERT entities ON;
  INSERT INTO entities (id, name_en, name_ar, region) VALUES (0, N'Unassigned', N'غير محددة', N'');
  SET IDENTITY_INSERT entities OFF;
  INSERT INTO entities (name_en, name_ar, region) VALUES
  (N'Ministry of Public Works and Housing', N'وزارة الأشغال العامة والإسكان', N'JO'),
  (N'Ministry of Health', N'وزارة الصحة', N'JO'),
  (N'Greater Amman Municipality', N'أمانة عمان الكبرى', N'JO'),
  (N'Miyahuna Water Company', N'شركة مياهنا', N'JO'),
  (N'National Electric Power Company', N'شركة الكهرباء الوطنية', N'JO'),
  (N'Jordan University of Science and Technology', N'جامعة العلوم والتكنولوجيا الأردنية', N'JO'),
  (N'Ministry of Investment', N'وزارة الاستثمار', N'SA'),
  (N'Ministry of Education', N'وزارة التعليم', N'SA'),
  (N'Royal Commission for Riyadh City', N'الهيئة الملكية لمدينة الرياض', N'SA'),
  (N'Abu Dhabi Municipality', N'بلدية مدينة أبوظبي', N'AE'),
  (N'Dubai Electricity and Water Authority', N'هيئة كهرباء ومياه دبي', N'AE');
`;

export const SEED_SQL = `
  ${CATEGORIES}
  IF NOT EXISTS (SELECT 1 FROM sources)  BEGIN ${SOURCES} END
  IF NOT EXISTS (SELECT 1 FROM entities) BEGIN ${ENTITIES} END
`;

export const applySeed = (pool) => pool.request().batch(SEED_SQL);

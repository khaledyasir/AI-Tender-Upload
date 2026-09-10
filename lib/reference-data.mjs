// Demo reference rows (categories + a few sources/entities per country) plus the
// mandatory id = 0 "Unassigned" placeholder each FK target needs.
//
// `applySeed` is idempotent — it only fills a table that is completely empty, so
// it is safe on every API boot. `npm run db:setup` also runs it after a rebuild.

const CATEGORIES = `
  INSERT INTO categories (id, name_en, name_ar) VALUES
  (0,  N'Unassigned', N'غير مصنّف'),
  (35, N'Consultancy Services', N'الدراسات والاستشارات'),
  (6,  N'Buildings', N'انشاءات الابنية'),
  (36, N'Roads & Bridges', N'الطرق والجسور والانفاق'),
  (37, N'Water & Sewage', N'المياه والصرف الصحي'),
  (38, N'Electromechanical', N'مقاولات الكهرباء والميكانيك'),
  (39, N'Specialized Works', N'اشغال متخصصة'),
  (12, N'Industrial and Supplies', N'الصناعات والتوريدات'),
  (15, N'Mgmt. & Financial Services', N'الخدمات الادارية والمالية'),
  (5,  N'Information and Communications Technology', N'تكنولوجيا المعلومات والاتصالات'),
  (1,  N'Audio & Visual', N'السمعية والبصرية'),
  (23, N'Real Estate', N'العقارات والايجارات'),
  (7,  N'Environment & Agriculture', N'البيئة والزراعة'),
  (16, N'Marketing', N'التسويق'),
  (11, N'Health & Laboratory', N'الصحة والادوات المخبرية'),
  (19, N'Monitoring & Security', N'المراقبة والحماية'),
  (17, N'Office Supplies & Printing', N'اللوازم المكتبية والطباعة'),
  (20, N'Training & Learning', N'التدريب والتعليم'),
  (10, N'Furniture & Decoration', N'اعمال الاثاث والديكور'),
  (40, N'Transport/Logistics', N'النقل/ الخدمات اللوجستية'),
  (14, N'Insurance', N'التامين'),
  (9,  N'Foods', N'الغذاء'),
  (43, N'Electrical Devices & Housewares', N'الاجهزة الكهربائية والادوات المنزلية'),
  (3,  N'Clothes & Textile', N'الملابس والنسيج'),
  (2,  N'Cleaning', N'الخدمات الفندقية والتنظيف'),
  (21, N'Automotive', N'الاليات والمركبات'),
  (30, N'Auctions & Scrap', N'المزادات العلنية والسكراب'),
  (22, N'Miscellaneous', N'متفرقات'),
  (41, N'Judicial Enforcement', N'مزادات القضايا التنفيذية');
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

// Each block runs only when its table is empty, so re-running never duplicates.
export const SEED_SQL = `
  IF NOT EXISTS (SELECT 1 FROM categories) BEGIN ${CATEGORIES} END
  IF NOT EXISTS (SELECT 1 FROM sources)    BEGIN ${SOURCES} END
  IF NOT EXISTS (SELECT 1 FROM entities)   BEGIN ${ENTITIES} END
`;

export const applySeed = (pool) => pool.request().batch(SEED_SQL);

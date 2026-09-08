import 'dotenv/config';
import sql from 'mssql/msnodesqlv8.js';

/*
 * TenderJo database schema (rebuilt).
 *
 *  - Clean, standard snake_case column names on every table.
 *  - No `regions` table. Each source and entity carries its own `region`
 *    column, expressed as an ISO country code (JO, SA, AE, ...).
 *  - NO NULLs anywhere. Every column is NOT NULL with a default:
 *      text/date  -> ''      numbers / foreign keys -> 0
 *    Each reference table has an id = 0 "Unassigned" placeholder row so the
 *    foreign keys stay valid when a tender has no category / entity / source.
 *  - `tenders.tender_status`  -> data attribute: New / Retendering / Modified / Extended / Cancelled
 *  - `tenders.review_state`   -> workflow only: Review / Approved   (kept separate on purpose)
 *  - `tenders.notice_type`    -> the procurement notice type (Arabic list from the client)
 *  - `tenders.attachment`     -> relative path: data/<countryCode>/tenders/<file>
 *  - `tenders.id`             -> INT IDENTITY starting at 1 and counting up.
 *  - Arabic text is inserted as N'...' Unicode literals / NVarChar params so it
 *    is stored correctly (no question marks).
 */

const connectionString =
    'Driver={ODBC Driver 17 for SQL Server};Server=localhost;Database=TenderJoDB;Trusted_Connection=yes;';

new sql.ConnectionPool({ connectionString }).connect().then(async pool => {
    await pool.request().batch(`
        IF OBJECT_ID('tenders', 'U') IS NOT NULL DROP TABLE tenders;
        IF OBJECT_ID('entities', 'U') IS NOT NULL DROP TABLE entities;
        IF OBJECT_ID('sources', 'U') IS NOT NULL DROP TABLE sources;
        IF OBJECT_ID('categories', 'U') IS NOT NULL DROP TABLE categories;
        IF OBJECT_ID('regions', 'U') IS NOT NULL DROP TABLE regions;
    `);

    await pool.request().batch(`
        CREATE TABLE categories (
            id       INT PRIMARY KEY,
            name_en  NVARCHAR(200) NOT NULL DEFAULT '',
            name_ar  NVARCHAR(200) NOT NULL DEFAULT ''
        );

        CREATE TABLE sources (
            id       INT IDENTITY(1,1) PRIMARY KEY,
            name_en  NVARCHAR(200) NOT NULL DEFAULT '',
            name_ar  NVARCHAR(200) NOT NULL DEFAULT '',
            region   NVARCHAR(10)  NOT NULL DEFAULT ''   -- region as country code
        );

        CREATE TABLE entities (
            id       INT IDENTITY(1,1) PRIMARY KEY,
            name_en  NVARCHAR(300) NOT NULL DEFAULT '',
            name_ar  NVARCHAR(300) NOT NULL DEFAULT '',
            region   NVARCHAR(10)  NOT NULL DEFAULT ''   -- region as country code
        );

        -- New columns added here must ALSO be added to ensureSchema() in
        -- lib/extraction.mjs (the additive-migration path for existing DBs).
        CREATE TABLE tenders (
            id                   INT IDENTITY(1,1) PRIMARY KEY,
            tender_number        NVARCHAR(100) NOT NULL DEFAULT '',
            tndr_name_en         NVARCHAR(500) NOT NULL DEFAULT '',
            tndr_name_ar         NVARCHAR(500) NOT NULL DEFAULT '',
            country_code         NVARCHAR(10)  NOT NULL DEFAULT 'JO',
            category_id          INT NOT NULL DEFAULT 0 FOREIGN KEY REFERENCES categories(id),
            entity_id            INT NOT NULL DEFAULT 0 FOREIGN KEY REFERENCES entities(id),
            entity_name          NVARCHAR(300) NOT NULL DEFAULT '',   -- free-text issuing entity (as extracted / edited)
            source_id            INT NOT NULL DEFAULT 0 FOREIGN KEY REFERENCES sources(id),
            publish_date         NVARCHAR(50)  NOT NULL DEFAULT '',
            deadline             NVARCHAR(50)  NOT NULL DEFAULT '',
            tender_price         NVARCHAR(100) NOT NULL DEFAULT '',
            tender_status        NVARCHAR(30)  NOT NULL DEFAULT 'New',      -- New / Retendering / Modified / Extended / Cancelled
            notice_type          NVARCHAR(120) NOT NULL DEFAULT '',
            review_state         NVARCHAR(20)  NOT NULL DEFAULT 'Review',   -- Review / Approved  (workflow only)
            attachment           NVARCHAR(500) NOT NULL DEFAULT '',
            source_url           NVARCHAR(1000) NOT NULL DEFAULT '',       -- portal page a URL-extracted tender came from ('' = uploaded file)
            confidence           FLOAT NOT NULL DEFAULT 0,
            bid_bond             NVARCHAR(100) NOT NULL DEFAULT '',
            qualifications       NVARCHAR(MAX) NOT NULL DEFAULT '',
            submission_location  NVARCHAR(500) NOT NULL DEFAULT '',
            description_en       NVARCHAR(MAX) NOT NULL DEFAULT '',
            description_ar       NVARCHAR(MAX) NOT NULL DEFAULT '',
            uploaded_at          DATETIME NOT NULL DEFAULT GETDATE()
        );
    `);

    // ---- Categories (id 0 = Unassigned placeholder) ------------------------
    await pool.request().batch(`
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
    `);

    // ---- Sources (id 0 = Unassigned; then demo rows) ---------------------
    await pool.request().batch(`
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
    `);

    // ---- Entities (id 0 = Unassigned; then demo rows) -------------------
    await pool.request().batch(`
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
    `);

    console.log('OK: schema rebuilt (no NULLs) with demo categories, sources and entities.');
    process.exit(0);
}).catch(e => {
    console.error(e);
    process.exit(1);
});

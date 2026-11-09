// The single source of truth for the database shape.
//
//  - `SCHEMA_SQL` is idempotent: every statement is guarded, so it is safe to
//    run on every API boot (fresh DB → full build; existing DB → add what's
//    missing). New columns/tables go here as another guarded statement.
//  - `DROP_SQL` tears everything down (used only by `npm run db:setup`).
//
// NO NULLs anywhere: text/date default '', numbers/FKs default 0. DATETIME
// sentinels use '1900-01-01' to mean "never" / "still running".

export const DROP_SQL = `
  IF OBJECT_ID('tender_flags','U')      IS NOT NULL DROP TABLE tender_flags;
  IF OBJECT_ID('tender_categories','U') IS NOT NULL DROP TABLE tender_categories;
  IF OBJECT_ID('scrape_runs','U')      IS NOT NULL DROP TABLE scrape_runs;
  IF OBJECT_ID('scrape_url_state','U') IS NOT NULL DROP TABLE scrape_url_state;
  IF OBJECT_ID('watchlists','U')       IS NOT NULL DROP TABLE watchlists;
  IF OBJECT_ID('tenders','U')          IS NOT NULL DROP TABLE tenders;
  IF OBJECT_ID('entities','U')         IS NOT NULL DROP TABLE entities;
  IF OBJECT_ID('sources','U')          IS NOT NULL DROP TABLE sources;
  IF OBJECT_ID('categories','U')       IS NOT NULL DROP TABLE categories;
  IF OBJECT_ID('regions','U')          IS NOT NULL DROP TABLE regions;
  IF OBJECT_ID('ad_types','U')         IS NOT NULL DROP TABLE ad_types;
  IF OBJECT_ID('tender_types','U')     IS NOT NULL DROP TABLE tender_types;
`;

export const SCHEMA_SQL = `
  IF OBJECT_ID('categories','U') IS NULL
    CREATE TABLE categories (
      id      INT PRIMARY KEY,
      name_en NVARCHAR(200) NOT NULL DEFAULT '',
      name_ar NVARCHAR(200) NOT NULL DEFAULT ''
    );

  IF OBJECT_ID('sources','U') IS NULL
    CREATE TABLE sources (
      id      INT IDENTITY(1,1) PRIMARY KEY,
      name_en NVARCHAR(200) NOT NULL DEFAULT '',
      name_ar NVARCHAR(200) NOT NULL DEFAULT '',
      region  NVARCHAR(10)  NOT NULL DEFAULT ''
    );

  IF OBJECT_ID('entities','U') IS NULL
    CREATE TABLE entities (
      id      INT IDENTITY(1,1) PRIMARY KEY,
      name_en NVARCHAR(300) NOT NULL DEFAULT '',
      name_ar NVARCHAR(300) NOT NULL DEFAULT '',
      region  NVARCHAR(10)  NOT NULL DEFAULT ''
    );

  IF OBJECT_ID('tenders','U') IS NULL
    CREATE TABLE tenders (
      id                  INT IDENTITY(1,1) PRIMARY KEY,
      tender_number       NVARCHAR(100)  NOT NULL DEFAULT '',
      tndr_name_en        NVARCHAR(500)  NOT NULL DEFAULT '',
      tndr_name_ar        NVARCHAR(500)  NOT NULL DEFAULT '',
      country_code        NVARCHAR(10)   NOT NULL DEFAULT 'JO',
      category_id         INT NOT NULL DEFAULT 0 FOREIGN KEY REFERENCES categories(id),
      entity_id           INT NOT NULL DEFAULT 0 FOREIGN KEY REFERENCES entities(id),
      entity_name         NVARCHAR(300)  NOT NULL DEFAULT '',
      source_id           INT NOT NULL DEFAULT 0 FOREIGN KEY REFERENCES sources(id),
      publish_date        NVARCHAR(50)   NOT NULL DEFAULT '',
      deadline            NVARCHAR(50)   NOT NULL DEFAULT '',
      tender_price        NVARCHAR(100)  NOT NULL DEFAULT '',
      tender_status       NVARCHAR(30)   NOT NULL DEFAULT 'New',
      notice_type         NVARCHAR(120)  NOT NULL DEFAULT '',
      review_state        NVARCHAR(20)   NOT NULL DEFAULT 'Review',
      attachment          NVARCHAR(500)  NOT NULL DEFAULT '',
      attachment_urls     NVARCHAR(MAX)  NOT NULL DEFAULT '[]',
      notes               NVARCHAR(MAX)  NOT NULL DEFAULT '',
      source_url          NVARCHAR(1000) NOT NULL DEFAULT '',
      confidence          FLOAT          NOT NULL DEFAULT 0,
      bid_bond            NVARCHAR(100)  NOT NULL DEFAULT '',
      qualifications      NVARCHAR(MAX)  NOT NULL DEFAULT '',
      submission_location NVARCHAR(500)  NOT NULL DEFAULT '',
      description_en      NVARCHAR(MAX)  NOT NULL DEFAULT '',
      description_ar      NVARCHAR(MAX)  NOT NULL DEFAULT '',
      uploaded_at         DATETIME       NOT NULL DEFAULT GETDATE()
    );

  IF OBJECT_ID('watchlists','U') IS NULL
    CREATE TABLE watchlists (
      id           INT IDENTITY(1,1) PRIMARY KEY,
      name         NVARCHAR(200)  NOT NULL DEFAULT '',
      country_code NVARCHAR(10)   NOT NULL DEFAULT '',
      urls         NVARCHAR(MAX)  NOT NULL DEFAULT '[]',
      active       BIT            NOT NULL DEFAULT 1,
      last_run_at  DATETIME       NOT NULL DEFAULT '1900-01-01',
      created_at   DATETIME       NOT NULL DEFAULT GETDATE()
    );

  IF OBJECT_ID('scrape_runs','U') IS NULL
    CREATE TABLE scrape_runs (
      id             INT IDENTITY(1,1) PRIMARY KEY,
      watchlist_id   INT           NOT NULL DEFAULT 0,
      watchlist_name NVARCHAR(200) NOT NULL DEFAULT '',
      country_code   NVARCHAR(10)  NOT NULL DEFAULT '',
      started_at     DATETIME      NOT NULL DEFAULT GETDATE(),
      finished_at    DATETIME      NOT NULL DEFAULT '1900-01-01',
      links_total    INT           NOT NULL DEFAULT 0,
      links_done     INT           NOT NULL DEFAULT 0,
      new_count      INT           NOT NULL DEFAULT 0,
      updated_count  INT           NOT NULL DEFAULT 0,
      skipped_count  INT           NOT NULL DEFAULT 0,
      failed_count   INT           NOT NULL DEFAULT 0,
      errors         NVARCHAR(MAX) NOT NULL DEFAULT '[]'
    );

  IF OBJECT_ID('scrape_url_state','U') IS NULL
    CREATE TABLE scrape_url_state (
      url_hash     NVARCHAR(64)   PRIMARY KEY,
      url          NVARCHAR(1000) NOT NULL DEFAULT '',
      content_hash NVARCHAR(64)   NOT NULL DEFAULT '',
      last_seen_at DATETIME       NOT NULL DEFAULT GETDATE(),
      last_status  NVARCHAR(20)   NOT NULL DEFAULT '',
      fail_count   INT            NOT NULL DEFAULT 0
    );

  IF OBJECT_ID('api_usage','U') IS NULL
    CREATE TABLE api_usage (
      id            INT IDENTITY(1,1) PRIMARY KEY,
      created_at    DATETIME      NOT NULL DEFAULT GETDATE(),
      kind          NVARCHAR(30)  NOT NULL DEFAULT '',
      model         NVARCHAR(50)  NOT NULL DEFAULT '',
      input_tokens  INT           NOT NULL DEFAULT 0,
      output_tokens INT           NOT NULL DEFAULT 0,
      cost_usd      FLOAT         NOT NULL DEFAULT 0
    );

  -- The bookmark-batch queue (URL tab), saved per country so it survives a
  -- reload/closed tab instead of only living in the browser tab's memory.
  IF OBJECT_ID('bookmark_queue','U') IS NULL
    CREATE TABLE bookmark_queue (
      country_code NVARCHAR(10)  PRIMARY KEY,
      items_json   NVARCHAR(MAX) NOT NULL DEFAULT '[]',
      updated_at   DATETIME      NOT NULL DEFAULT GETDATE()
    );

  -- Recently uploaded bookmark files (name + extracted links), shared by all users
  -- so anyone can reload one into the queue without finding the file again.
  IF OBJECT_ID('bookmark_files','U') IS NULL
    CREATE TABLE bookmark_files (
      id         INT IDENTITY(1,1) PRIMARY KEY,
      name       NVARCHAR(200)  NOT NULL,
      links_json NVARCHAR(MAX)  NOT NULL DEFAULT '[]',
      created_at DATETIME       NOT NULL DEFAULT GETDATE()
    );

  -- Multi-user accounts. The very first row is seeded from ADMIN_USER/
  -- ADMIN_PASS (see lib/user-auth.mjs) so a fresh clone can still log in;
  -- every account after that is created via the admin's "Manage users" page.
  IF OBJECT_ID('users','U') IS NULL
    CREATE TABLE users (
      id            INT IDENTITY(1,1) PRIMARY KEY,
      username      NVARCHAR(50)  NOT NULL UNIQUE,
      password_hash NVARCHAR(200) NOT NULL,
      password_salt NVARCHAR(64)  NOT NULL,
      role          NVARCHAR(20)  NOT NULL DEFAULT 'viewer',
      active        BIT           NOT NULL DEFAULT 1,
      created_at    DATETIME      NOT NULL DEFAULT GETDATE(),
      created_by    NVARCHAR(50)  NOT NULL DEFAULT ''
    );

  -- ── additive column migrations (one guarded line each) ──────────────────
  IF COL_LENGTH('tenders','source_url') IS NULL
    ALTER TABLE tenders ADD source_url NVARCHAR(1000) NOT NULL DEFAULT '';
  IF COL_LENGTH('scrape_runs','links_total') IS NULL
    ALTER TABLE scrape_runs ADD links_total INT NOT NULL DEFAULT 0, links_done INT NOT NULL DEFAULT 0;
  IF COL_LENGTH('scrape_runs','country_code') IS NULL
    ALTER TABLE scrape_runs ADD country_code NVARCHAR(10) NOT NULL DEFAULT '';
  IF COL_LENGTH('tenders','attachment_urls') IS NULL
    ALTER TABLE tenders ADD attachment_urls NVARCHAR(MAX) NOT NULL DEFAULT '[]';
  IF COL_LENGTH('tenders','notes') IS NULL
    ALTER TABLE tenders ADD notes NVARCHAR(MAX) NOT NULL DEFAULT '';

  -- ── TENDERGlobal alignment (Field Standard v1.1) ─────────────────────────
  -- categories/entities/sources keep the LIVE ids: categories.id IS the live
  -- CMS_Category id; entities.live_id / sources.live_id are the live
  -- CMS_tender_publisher / CMS_TenderResourceName ids (0 = not in the live list
  -- yet, i.e. a pending row a reviewer added). See server/lib/reference-data.mjs.
  IF COL_LENGTH('categories','parent_id') IS NULL
    ALTER TABLE categories ADD parent_id INT NOT NULL DEFAULT 0, sort_order INT NOT NULL DEFAULT 0;
  IF COL_LENGTH('entities','live_id') IS NULL
    ALTER TABLE entities ADD live_id INT NOT NULL DEFAULT 0, type_id INT NOT NULL DEFAULT 0, website NVARCHAR(300) NOT NULL DEFAULT '';
  IF COL_LENGTH('sources','live_id') IS NULL
    ALTER TABLE sources ADD live_id INT NOT NULL DEFAULT 0;
  -- EXEC: the column may have been added earlier in this same batch.
  IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_entities_live')
    EXEC('CREATE INDEX ix_entities_live ON entities(live_id)');
  IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'ix_sources_live')
    EXEC('CREATE INDEX ix_sources_live ON sources(live_id)');

  IF OBJECT_ID('ad_types','U') IS NULL
    CREATE TABLE ad_types (
      id      INT PRIMARY KEY,
      name_en NVARCHAR(255) NOT NULL DEFAULT '',
      name_ar NVARCHAR(255) NOT NULL DEFAULT ''
    );
  IF OBJECT_ID('tender_types','U') IS NULL
    CREATE TABLE tender_types (
      id      INT PRIMARY KEY,
      name_en NVARCHAR(255) NOT NULL DEFAULT '',
      name_ar NVARCHAR(255) NOT NULL DEFAULT ''
    );

  IF COL_LENGTH('tenders','ad_type_id') IS NULL
    ALTER TABLE tenders ADD ad_type_id INT NOT NULL DEFAULT 0;
  IF COL_LENGTH('tenders','approved_at') IS NULL
    ALTER TABLE tenders ADD approved_at DATETIME NOT NULL DEFAULT '1900-01-01',
                            approved_by NVARCHAR(50) NOT NULL DEFAULT '',
                            updated_at DATETIME NOT NULL DEFAULT GETDATE(),
                            exported_at DATETIME NOT NULL DEFAULT '1900-01-01',
                            live_tender_id INT NOT NULL DEFAULT 0;

  -- A tender has 1..10 categories (PDF: CMS_Tender_Category TNC_TND_ID + TNC_CAT_ID).
  -- tenders.category_id stays as the primary (first) one.
  IF OBJECT_ID('tender_categories','U') IS NULL
    CREATE TABLE tender_categories (
      tender_id   INT NOT NULL FOREIGN KEY REFERENCES tenders(id) ON DELETE CASCADE,
      category_id INT NOT NULL FOREIGN KEY REFERENCES categories(id),
      PRIMARY KEY (tender_id, category_id)
    );
`;

export const applySchema = (pool) => pool.request().batch(SCHEMA_SQL);
export const dropAll = (pool) => pool.request().batch(DROP_SQL);

// Which countries a (non-admin) user may see: '' = all of them, otherwise a list like 'JO,PS'.
// Kept OUT of the big migration batch on purpose: if the database account may not ALTER tables this must
// not stop the server (or the login) from working, country limits simply stay off until the column exists.
export const USER_COUNTRIES_SQL = "IF COL_LENGTH('users','countries') IS NULL ALTER TABLE users ADD countries NVARCHAR(500) NOT NULL DEFAULT ''";

// Optional additions, each in its OWN batch and kept out of SCHEMA_SQL on purpose: if the database account may not ALTER or
// CREATE, startup and login must still work. Without them the feature is simply off (tenders just do not remember their run
// log; flagged cases say they are not available) until the SQL is run once by a database owner.
export const RUN_LOG_SQL = `
  IF COL_LENGTH('tenders','run_log') IS NULL
    ALTER TABLE tenders ADD run_log NVARCHAR(200) NOT NULL DEFAULT '', run_dates NVARCHAR(60) NOT NULL DEFAULT '';
`;
export const FLAGS_SQL = `
  IF OBJECT_ID('tender_flags','U') IS NULL
    CREATE TABLE tender_flags (
      id            INT IDENTITY(1,1) PRIMARY KEY,
      tender_id     INT NOT NULL DEFAULT 0,
      reason        NVARCHAR(40)   NOT NULL DEFAULT '',
      note          NVARCHAR(MAX)  NOT NULL DEFAULT '',
      flagged_by    NVARCHAR(50)   NOT NULL DEFAULT '',
      flagged_at    DATETIME       NOT NULL DEFAULT GETDATE(),
      status        NVARCHAR(10)   NOT NULL DEFAULT 'open',
      resolved_by   NVARCHAR(50)   NOT NULL DEFAULT '',
      resolved_at   DATETIME       NOT NULL DEFAULT '1900-01-01',
      country_code  NVARCHAR(10)   NOT NULL DEFAULT '',
      tender_number NVARCHAR(100)  NOT NULL DEFAULT '',
      title         NVARCHAR(500)  NOT NULL DEFAULT '',
      source_url    NVARCHAR(1000) NOT NULL DEFAULT '',
      run_log       NVARCHAR(200)  NOT NULL DEFAULT '',
      run_dates     NVARCHAR(60)   NOT NULL DEFAULT '',
      snapshot      NVARCHAR(MAX)  NOT NULL DEFAULT ''
    );
`;
let runLogReady = false;
let flagsReady = false;
let lastTry = 0;
const lastError = { runLog: '', flags: '' };
export const hasRunLog = () => runLogReady;
export const hasFlags = () => flagsReady;
/** Why the optional parts are off (the database's own message), '' when they are on. */
export const optionalSchemaError = () => lastError.flags || lastError.runLog;
export async function applyOptionalSchema(pool) {
  lastTry = Date.now();
  for (const [key, name, sqlText, on] of [['runLog', 'tenders.run_log', RUN_LOG_SQL, (v) => { runLogReady = v; }], ['flags', 'tender_flags', FLAGS_SQL, (v) => { flagsReady = v; }]]) {
    try { await pool.request().batch(sqlText); on(true); lastError[key] = ''; }
    catch (err) {
      on(false);
      if (lastError[key] !== err.message) { // said once per reason, not on every retry
        console.error(`[db] Could not add ${name}, so that feature is OFF (everything else works). Run ${key === 'flags' ? 'FLAGS_SQL' : 'RUN_LOG_SQL'} from server/lib/schema.mjs once as a database owner to turn it on:`, err.message);
      }
      lastError[key] = err.message;
    }
  }
}
/** Try again (at most every minGapMs) while something is off, so SQL run by a database owner takes effect without a restart. */
export async function retryOptionalSchema(pool, minGapMs = 20000) {
  if ((runLogReady && flagsReady) || Date.now() - lastTry < minGapMs) return;
  await applyOptionalSchema(pool);
}

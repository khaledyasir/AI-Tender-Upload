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
  IF OBJECT_ID('scrape_runs','U')      IS NOT NULL DROP TABLE scrape_runs;
  IF OBJECT_ID('scrape_url_state','U') IS NOT NULL DROP TABLE scrape_url_state;
  IF OBJECT_ID('watchlists','U')       IS NOT NULL DROP TABLE watchlists;
  IF OBJECT_ID('tenders','U')          IS NOT NULL DROP TABLE tenders;
  IF OBJECT_ID('entities','U')         IS NOT NULL DROP TABLE entities;
  IF OBJECT_ID('sources','U')          IS NOT NULL DROP TABLE sources;
  IF OBJECT_ID('categories','U')       IS NOT NULL DROP TABLE categories;
  IF OBJECT_ID('regions','U')          IS NOT NULL DROP TABLE regions;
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

  -- ── additive column migrations (one guarded line each) ──────────────────
  IF COL_LENGTH('tenders','source_url') IS NULL
    ALTER TABLE tenders ADD source_url NVARCHAR(1000) NOT NULL DEFAULT '';
  IF COL_LENGTH('scrape_runs','links_total') IS NULL
    ALTER TABLE scrape_runs ADD links_total INT NOT NULL DEFAULT 0, links_done INT NOT NULL DEFAULT 0;
  IF COL_LENGTH('scrape_runs','country_code') IS NULL
    ALTER TABLE scrape_runs ADD country_code NVARCHAR(10) NOT NULL DEFAULT '';
  IF COL_LENGTH('tenders','attachment_urls') IS NULL
    ALTER TABLE tenders ADD attachment_urls NVARCHAR(MAX) NOT NULL DEFAULT '[]';
`;

export const applySchema = (pool) => pool.request().batch(SCHEMA_SQL);
export const dropAll = (pool) => pool.request().batch(DROP_SQL);

# TenderJo Intelligence

A bilingual (Arabic / English) tender-extraction dashboard. Pulls tender notices
out of **uploaded documents** (images, PDF, Word `.docx`, plain text) or **portal
URLs** (jafdop, university SharePoint pages, ungm.org, …) with Claude, then lets
you review, edit and approve each one before it feeds a downstream classifier.

## Prerequisites

- **Node.js 20+**
- **SQL Server** reachable at `localhost` (Express edition is fine) with the
  **ODBC Driver 17 for SQL Server** installed. Windows auth by default — the app
  **creates the `TenderJoDB` database, all tables and the demo data itself** on
  first run.
- A **Claude API key**.

## Setup — two commands

```bash
git clone https://github.com/khaledyasir/AI-Tender-Upload.git
cd AI-Tender-Upload

npm install          # also downloads the browser Playwright needs and writes .env
# open .env and paste your CLAUDE_API_KEY  (only step you have to do by hand)
npm run dev:all      # first run builds the DB + schema + demo data, then serves
```

Then open the Vite URL it prints (http://localhost:5173) and sign in.

`npm run dev:all` is the **development** setup (Vite with hot-reload on `:5173`
proxying the API on `:3010`). For a machine that should just *run* the app, see
**Running it on a server** below.

### Updating later

```bash
git pull
npm install          # only if dependencies changed
npm run dev:all      # (or: npm run build && npm start) — schema migrates on boot
```

### `.env`

`npm install` copies `.env.example` to `.env`. The only value you must set is
`CLAUDE_API_KEY`. Everything else has a working default:

```env
CLAUDE_API_KEY=sk-ant-...            # required
CLAUDE_MODEL=claude-sonnet-5
DB_SERVER=localhost                  # SQL Server host
DB_NAME=TenderJoDB
# DB_USER= / DB_PASSWORD=            # set only for SQL Server auth (else Windows auth)
ADMIN_USER=admin                     # dashboard login (temporary local gate)
ADMIN_PASS=change-me
APPROVAL_WEBHOOK_URL=                # optional external hand-off on Publish
API_PORT=3010
SCRAPE_CONCURRENCY=4                 # scheduled scraper — parallel page loads
SCRAPE_FETCH_PDFS=0                  # 1 = open linked PDFs to fill blank fields (see below)
```

The dashboard opens on a **login screen**; sign in with `ADMIN_USER` / `ADMIN_PASS`
(the API prints them on startup). Placeholder gate — swap `/api/login` for a real
identity source later.

### Handy scripts

| command | what |
|---|---|
| `npm run dev:all` | dev: Vite + API, hot-reload (creates/migrates the DB on boot) |
| `npm run build` | `tsc` + `vite build` → `dist/` |
| `npm start` | production: one process serving the built UI **and** the API on `API_PORT` |
| `npm test` | `node --test` — unit tests for the extraction parsers / URL helpers |
| `npm run scrape` | run the scheduled scraper once (`server/scrape-job.mjs` — see below) |
| `npm run db:import-live` | re-sync the live TenderJo reference lists (see *Reference data*) |
| `npm run db:convert-live <dump.sql>` | rebuild `shared/` from a newer live-DB dump |
| `npm run db:import <file.json>` | add extra (pending) sources/entities from a JSON file |
| `npm run e2e` | end-to-end check on a throwaway database (search, matching, approval, export, sources) |
| `npm run db:check` | print schema + row counts (run in a UTF-8 console for Arabic) |
| `npm run db:setup` | **destructive** — drop every table and rebuild empty + demo data |

## Running it on a server

For a machine that keeps the site up (a company Windows box, the boss's PC), skip
`dev:all`:

```bash
npm install
# edit .env — CLAUDE_API_KEY, and DB_* if SQL Server isn't local Windows-auth
npm run build          # compiles the UI into dist/
npm start              # serves UI + API on one port (http://<machine>:3010)
```

**Keep it running / start on boot** — pick one:

- **PM2** (simplest): `npm i -g pm2 && pm2 start server/index.mjs --name tenderjo && pm2 save`,
  then `pm2 startup` (Linux) or `npm i -g pm2-installer` (Windows service).
- **NSSM**: wrap `node server/index.mjs` as a Windows service.
- **Task Scheduler**: a "at log on" task running `npm start` in the project dir.

**Updating** — after a one-time setup, `git pull` is all you do. Once: `git checkout main`,
`git pull origin main`, `npm install` (this turns on the `.githooks/post-merge` hook and
makes `main` track `origin/main`). From then on every `git pull` installs changed
packages, rebuilds the UI and restarts the PM2 app named `tenderjo` (without PM2 it
tells you to restart the server yourself).

For other people on the LAN to reach it, open the port in Windows Firewall. The
login gate is fine for an internal network but is **not** hardened for the public
internet — put it behind a reverse proxy + real auth before exposing it.

### The database on the target machine

The app **creates `TenderJoDB`, all tables and demo reference rows itself** on
first run — you only need a reachable SQL Server:

- **Own PC / local SQL Server** — install SQL Server Express + ODBC Driver 17,
  leave `.env` DB_* at defaults.
- **A company DB server** — set `DB_SERVER`, `DB_USER`, `DB_PASSWORD`. The login
  needs the `dbcreator` role for the first run, or ask the DBA to pre-create an
  empty `TenderJoDB` and grant `db_owner` on it.
- **Linux / Docker** — the current driver (`msnodesqlv8`) is Windows-only; on
  Linux switch `mssql` to its `tedious` driver (a ~10-line change in `server/lib/db.mjs`).

Backups are SQL Server's job (SSMS "Back Up Database" / `sqlcmd`). Also back up
the `data/` folder — it holds uploaded images/PDFs and isn't in git.

### Accounts and passwords

`ADMIN_USER` / `ADMIN_PASS` in `.env` are read **once**, to create the first admin when the
users table is empty — changing `.env` later does **not** change that password. Instead:

- **Everyone** can change their own password: Profile → **Change password** (needs the current
  one, min 8 characters; other signed-in devices of that account are signed out).
- **Admins** can reset anyone's: Manage users → key icon → new password (that user is signed
  out everywhere). Deactivating or deleting a user also ends their sessions immediately.

### Reference data = the LIVE TenderJo lists (loaded automatically)

`categories`, publishers (`entities`), portals/newspapers (`sources`), ad types and
tender types are the **live TENDERGlobal lookup tables**, converted once from
`reference-source/tenderltd.sql` (kept locally, not in git) by
`npm run db:convert-live reference-source/tenderltd.sql` into
`shared/category-tree.json` + `shared/reference/*.json` (committed). The first API boot
loads them (≈8k publishers, 103 resources, 292 categories, 20 ad types) **keeping the
live IDs**, so an approved tender can be crossed to the TenderJo site by ID.

- `categories.id` **is** the live `cat_id`. `entities.live_id` / `sources.live_id` are
  the live `tpb_id` / `res_id` (`0` = a *pending* row a reviewer added that isn't in
  the live list yet). The app's own `id` stays the local key.
- Existing DBs migrate in place: a demo/auto-created publisher or source whose name
  matches a live one **adopts** its live id (tenders stay linked); old category ids the
  live list doesn't have are remapped by name (else "unassigned").
- `npm run db:import-live` re-syncs from the JSON (idempotent, keeps tenders and
  pending rows). To refresh from a newer dump, re-run `db:convert-live` first.
- `npm run db:import your-file.json` still adds **extra** (pending) rows; `--replace`
  never touches rows that carry a live id.

### Sources: the "Pending" option and the admin upload

A source is mandatory on every tender, but the live list can be missing one.

- **Reviewers** — in any source picker choose **Pending** (always the last row), or type a
  name and choose "Add … as a pending source". That creates (or reuses) a *pending* source
  (`live_id = 0`) for the country, so work isn't blocked. A tender on a pending source can be
  approved, but is **held back from the TenderJo handoff** (`skipped: sourcePending`) because
  the live table needs a real resource id.
- **Admins** — Profile → **Sources (admin)**: add one source, or **Upload CSV**
  (`name_en,name_ar,region,live_id` — region is JO/SA/AE/BH/IQ/OM/SY/PS/QA/LB/LY or `WW`
  for global; a template can be downloaded; Excel: Save As → CSV UTF-8). Rows without a
  `live_id` are added as pending. Rows **with** a `live_id` update the live source, or
  **adopt** a same-named pending one in place — every tender already using it is linked and
  is released to the handoff automatically. The same panel lists pending sources with a
  "Set live id" box. Re-uploading the same file never duplicates.
- API: `POST /api/sources` (editor+) and `POST /api/sources/import` (admin only).

### Name matching ("match case names")

`server/lib/matching.mjs` is the one place names become IDs — used by image upload, URL
extract, the scheduled scraper, `scripts/dev/bulk-process.mjs` and the dropdown search:

- Names are normalised (hamza/alef/yaa/taa-marbuta, diacritics, tatweel, digits,
  punctuation, "ال", spacing) and compared by token overlap. A same-country match ≥ 0.9
  is **auto-linked**; anything weaker is left for the reviewer to pick.
- Claude is given the **closed lists** of ad types and categories (ids) and returns
  `adTypeId` + `categoryIds`; invalid ids are dropped server-side. The publisher name
  is matched by code (8k names can't go in a prompt).
- A publisher that matches nothing is saved once as a **pending** row (reused on the
  next match, never duplicated); the review modal flags it "not matched".
- In the review modal the publisher and source pickers are **searchable dropdowns**
  (server-side type-ahead, Arabic or English).

### Handoff to the TenderJo site (by ID)

Approving a tender (Review → Approved) is gated by the Field Standard's Required
fields: both titles, publish + deadline date (real dates), publisher, notice type,
source, country, a source link/attachment, and 1–10 categories. Then the TenderJo
site **pulls** them — set `EXPORT_API_KEY` in `.env` and call:

```
GET  /api/export/tenders[?all=1&country=JO&since=2026-09-01&limit=200]   X-Api-Key: <key>
POST /api/export/ack   { "items": [ { "tender_id": 12, "live_tender_id": 98765 } ] }
```

Each tender carries `tender_id` (ours) plus the live ids (`publisher_id`, `resource_id`,
`ad_type_id`, `tender_type_id`, `category_ids`) in the PDF's field names; the site
acknowledges with its own `TND_ID` (`live_tender_id`). Un-acknowledged or since-edited
approved tenders are what a plain GET returns; rows failing validation come back under
`skipped` with the reason. `APPROVAL_WEBHOOK_URL` optionally pushes the same payload.

`npm run e2e` builds a throwaway DB and checks this whole path.

## How extraction works

- **Documents** — `POST /api/extract-tenders` (multipart `images` field + `country`,
  `sourceId`). Images and PDFs go to Claude natively; `.docx` is converted to text
  first. Each file is saved under `data/<country>/tenders/` and its path stored in
  `attachment`.
- **URLs** — `POST /api/extract-tender-url` (`{ url, country, sourceId, sinceDate? }`).
  Playwright renders the page (handles ASP.NET postbacks / SharePoint / lazy grids),
  the main content is pruned and sent to Claude via a tool schema. Listing pages are
  crawled one level deep. `sinceDate` skips anything published earlier. A bookmarks
  `.html` file can be queued to run many URLs in a batch.
- Both paths **deduplicate** against what's already stored (same `tender_number` in
  the same country, or same Arabic title + entity when there's no number) so
  re-running a source doesn't create copies.
- Extracted rows land in **Review**; nothing is published until a human approves it.

## Scheduled scraping

For sources that publish on a portal (not newspapers / social pages), the app can
re-check them automatically.

1. **Build a watchlist.** In the dashboard, pick the country in the top bar, open
   the **Watchlists** tab, and add a list — paste URLs or drop an exported
   browser-bookmarks `.html`. Facebook / Instagram / X links are skipped on
   import. A watchlist belongs to the country selected when you create it.
2. **Run the job.** `npm run scrape` (= `node server/scrape-job.mjs`) walks every **active** watchlist:
   - `--country LY` — only that country's lists   `--watchlist <id|name>` — just one
   - `--dry-run` — render + fingerprint, write nothing   `--limit N` — first N links per list
   - `--force` — ignore the "another run is in progress" guard
3. **Schedule it.** `./scripts/ops/setup-schedule.ps1` registers a Windows task that
   runs the scraper daily at **17:00 and 22:00** (evening, when data entry files
   most tenders). `./scripts/ops/setup-schedule.ps1 -Remove` deletes it. Output is
   appended to `scrape-job.log`.

How it keeps the Claude bill down: each URL's rendered listing text is hashed. If
the hash matches the last visit, the page is **skipped with no Claude call**. The
first run pays for every changed page; later runs only pay for pages that moved.
`sinceDate` is set automatically from the watchlist's last run.

- New tenders → **Review**. A known tender whose deadline / price / notice type
  changed (or that was cancelled) is **updated in place** and pushed back to
  Review with `tender_status` set to Extended / Modified / Cancelled.
- Progress and results show on the **Scheduled** tab (per country): a live
  "running" card, then a summary of links accessed / new / updated / unchanged /
  failed, plus the links that failed.
- `SCRAPE_CONCURRENCY` (default 4) caps parallel page loads. `SCRAPE_FETCH_PDFS=1`
  additionally opens each tender's linked PDF/Word doc to fill missing fields —
  **off by default**; leave it off until the machine can reach the portals' file
  hosts.

## Database

`server/lib/schema.mjs` holds the whole schema as one **idempotent** batch (guarded
`CREATE` / `ALTER`); `server/lib/reference-data.mjs` loads the live reference lists (above)
while their tables have no live rows, and backfills `ad_type_id` / category links on
older tenders.
`server/lib/db.mjs` applies both on first connect — so a fresh machine needs no setup step, and a
new column added to `SCHEMA_SQL` migrates itself on the next boot. `npm run
db:setup` only drops-and-rebuilds. `snake_case` everywhere.

| table | key columns |
|-------|-------------|
| `categories` | `id` (= live `cat_id`), `name_en`, `name_ar`, `parent_id`, `sort_order` |
| `sources` | `id`, `name_en`, `name_ar`, `region` (country code), `live_id` (live `res_id`, 0 = pending) |
| `entities` | `id`, `name_en`, `name_ar`, `region`, `live_id` (live `tpb_id`, 0 = pending), `type_id` (live tender type), `website` |
| `ad_types`, `tender_types` | `id` (live id), `name_en`, `name_ar` |
| `tenders` | `id`, `tender_number`, `tndr_name_en`, `tndr_name_ar`, `country_code`, `category_id` (primary), `entity_id`, `entity_name`, `source_id`, `ad_type_id`, `publish_date`, `deadline`, `tender_price`, `tender_status`, `notice_type`, `review_state`, `attachment`, `source_url`, `confidence`, `bid_bond`, `qualifications`, `submission_location`, `description_en`, `description_ar`, `uploaded_at`, `approved_at`, `approved_by`, `updated_at`, `exported_at`, `live_tender_id` |
| `tender_categories` | `tender_id` → `tenders` (cascade), `category_id` → `categories` — 1..10 per tender (PDF `CMS_Tender_Category`) |
| `watchlists` | `id`, `name`, `country_code`, `urls` (JSON array), `active`, `last_run_at` |
| `scrape_runs` | `id`, `watchlist_id`, `watchlist_name`, `country_code`, `started_at`, `finished_at`, `links_total`, `links_done`, `new_count`, `updated_count`, `skipped_count`, `failed_count`, `errors` (JSON) |
| `scrape_url_state` | `url_hash` (PK), `url`, `content_hash`, `last_seen_at`, `last_status`, `fail_count` — per-URL fingerprint for the unchanged-page skip |

- No `regions` table — each source/entity carries its own `region` as an ISO country code (`JO`, `SA`, `AE`, …).
- `tender_status` is a data attribute: **New / Retendering / Modified / Extended / Cancelled**.
- `review_state` is the workflow only: **Review / Approved**.
- `source_url` is set for URL-extracted tenders (`''` = uploaded file); the UI uses it to route a tender to the Images vs URL section.
- `attachment` is a relative path `data/<country>/tenders/<file>` (image) or a portal document link (URL).
- All Arabic is stored in `NVARCHAR` with `N'…'` literals / `NVarChar` params.

## Layout

```
server/                    backend (Node + Express, SQL Server)
  index.mjs                  API: auth, extraction, tenders, sources, export, watchlists
  extract-url.mjs            Playwright + Claude URL extraction (SSRF guard, content hash)
  scrape-job.mjs             scheduled scraper — walks active watchlists, files new tenders
  lib/
    db.mjs                   connection — env config, auto-create DB, self-healing pool
    schema.mjs               idempotent schema (single source of truth) + DROP
    reference-data.mjs       loads the live reference lists, migrates older databases
    matching.mjs             name matching: normalise → match → publisher / ad type / category ids
    extraction.mjs           prompts, JSON recovery, normalisation, tender read/write
    export.mjs               approval rules + the TenderJo handoff payload
    sources.mjs  csv.mjs     pending sources + the admin CSV upload
    user-auth.mjs  usage.mjs  url-state.mjs  pdf-enrich.mjs

shared/                    data used by BOTH the server and the dashboard
  category-tree.json         the live category taxonomy
  reference/                 live publishers, resources, ad types, tender types (JSON)

src/                       React + Vite dashboard (main.tsx, lib.ts, Profile / SourcesAdmin, pickers…)
public/                    static assets (flags, logos)

scripts/
  postinstall.mjs            writes .env, downloads Chromium (after npm install)
  db/                        setup (destructive rebuild), check-db, import-live, import-reference,
                             convert-live-sql, reference-data.example.json
  ops/                       setup-schedule.ps1 + run-scrape.cmd (Windows scheduled scraper)
  dev/                       e2e-check.mjs, bulk-process.mjs (dev helper for ./tables/*.jpg)

test/                      node:test unit tests
docs/                      TENDERGlobal "Tender Source API – Database Field Standard" (PDF)
reference-source/          (git-ignored) raw live-DB dump used only by db:convert-live
data/  backups/  dist/     (git-ignored) uploads, local DB dumps, build output
index.html  vite.config.ts  tsconfig.json  package.json  .env.example   root config
```

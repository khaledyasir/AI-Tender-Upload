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
| `npm run scrape` | run the scheduled scraper once (`node scrape-job.mjs` — see below) |
| `npm run db:import <file.json>` | load real sources/entities (`--replace` to wipe demo rows first) |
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

- **PM2** (simplest): `npm i -g pm2 && pm2 start server.mjs --name tenderjo && pm2 save`,
  then `pm2 startup` (Linux) or `npm i -g pm2-installer` (Windows service).
- **NSSM**: wrap `node server.mjs` as a Windows service.
- **Task Scheduler**: a "at log on" task running `npm start` in the project dir.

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
  Linux switch `mssql` to its `tedious` driver (a ~10-line change in `lib/db.mjs`).

Backups are SQL Server's job (SSMS "Back Up Database" / `sqlcmd`). Also back up
the `data/` folder — it holds uploaded images/PDFs and isn't in git.

### Loading real sources, entities and categories

The demo rows are Jordan/Saudi/UAE placeholders. Replace them:

- **Sources & entities** — put the real lists in a JSON file
  (see `reference-data.example.json` for the shape) and run
  `npm run db:import your-file.json --replace`.
- **Categories** — the full TenderJo taxonomy (28 parents + 261 sub-categories)
  is already loaded, from `lib/category-tree.json`. That same file feeds the
  dashboard's category picker, so to change the taxonomy edit **only that file**
  and restart — the DB tops itself up on boot.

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
2. **Run the job.** `node scrape-job.mjs` walks every **active** watchlist:
   - `--country LY` — only that country's lists   `--watchlist <id|name>` — just one
   - `--dry-run` — render + fingerprint, write nothing   `--limit N` — first N links per list
   - `--force` — ignore the "another run is in progress" guard
3. **Schedule it.** `./scripts/setup-schedule.ps1` registers a Windows task that
   runs the scraper daily at **17:00 and 22:00** (evening, when data entry files
   most tenders). `./scripts/setup-schedule.ps1 -Remove` deletes it. Output is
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

`lib/schema.mjs` holds the whole schema as one **idempotent** batch (guarded
`CREATE` / `ALTER`); `lib/reference-data.mjs` builds the `categories` seed from
`lib/category-tree.json` (topping up any missing id) plus demo sources/entities.
`lib/db.mjs` applies both on first connect — so a fresh machine needs no setup step, and a
new column added to `SCHEMA_SQL` migrates itself on the next boot. `npm run
db:setup` only drops-and-rebuilds. `snake_case` everywhere.

| table | key columns |
|-------|-------------|
| `categories` | `id`, `name_en`, `name_ar` |
| `sources` | `id`, `name_en`, `name_ar`, `region` (country code) |
| `entities` | `id`, `name_en`, `name_ar`, `region` (country code) |
| `tenders` | `id`, `tender_number`, `tndr_name_en`, `tndr_name_ar`, `country_code`, `category_id`, `entity_id`, `entity_name`, `source_id`, `publish_date`, `deadline`, `tender_price`, `tender_status`, `notice_type`, `review_state`, `attachment`, `source_url`, `confidence`, `bid_bond`, `qualifications`, `submission_location`, `description_en`, `description_ar`, `uploaded_at` |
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
server.mjs               Express API (auth, extraction endpoints, tender + watchlist CRUD)
extract-url.mjs          Playwright + Claude URL extraction (SSRF guard, content hash)
scrape-job.mjs           scheduled scraper — walks active watchlists, files new tenders
db-setup.mjs             destructive rebuild (npm run db:setup)
index.html               Vite entry

lib/db.mjs               DB connection — env config, auto-create DB, self-healing pool
lib/schema.mjs           idempotent schema (the single source of truth) + DROP
lib/reference-data.mjs   builds the categories seed from category-tree.json; demo sources/entities
lib/category-tree.json   the TenderJo taxonomy — feeds BOTH the DB seed and the UI picker
lib/extraction.mjs       prompt, JSON recovery, normalisation, tender DB read/write, diffTender

src/                     React + Vite dashboard
  main.tsx  lib.ts  auth.ts  Login.tsx  Scheduled.tsx  CountryPicker.tsx  CategoryTreeSelect.tsx

scripts/
  postinstall.mjs        writes .env, downloads Chromium (runs after npm install)
  import-reference.mjs    npm run db:import — load real sources/entities
  setup-schedule.ps1     registers the twice-a-day Windows task
  run-scrape.cmd         wrapper the task runs (logs to scrape-job.log)
  check-db.mjs           npm run db:check
  bulk-process.mjs       dev helper: run ./tables/*.jpg through the pipeline

reference-data.example.json   shape for npm run db:import
test/                         node:test unit tests
```

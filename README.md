# TenderJo Intelligence

A bilingual (Arabic / English) tender-extraction dashboard. Pulls tender notices
out of **uploaded documents** (images, PDF, Word `.docx`, plain text) or **portal
URLs** (jafdop, university SharePoint pages, ungm.org, …) with Claude, then lets
you review, edit and approve each one before it feeds a downstream classifier.

## Prerequisites

- **Node.js 20+**
- **SQL Server** with the **ODBC Driver 17 for SQL Server**, and a database named
  `TenderJoDB` reachable at `localhost` with `Trusted_Connection` (Windows auth).
- A **Claude API key**.

## Setup

```bash
git clone https://github.com/khaledyasir/AI-Tender-Upload.git
cd AI-Tender-Upload

npm install
npx playwright install chromium     # browser used for URL extraction (npm install does NOT do this)

cp .env.example .env                 # then edit .env — see below
npm run db:setup                     # (re)creates the schema + demo categories, sources, entities

npm run dev:all                      # Vite (frontend) + API on http://localhost:3010
```

Open the Vite URL shown in the terminal. On Windows you can also double-click `start.bat`.

### `.env`

```env
CLAUDE_API_KEY=sk-ant-...            # required
CLAUDE_MODEL=claude-sonnet-5         # optional
ADMIN_USER=admin                     # login for the dashboard (temporary local gate)
ADMIN_PASS=change-me
APPROVAL_WEBHOOK_URL=                # optional external hand-off on Publish
API_PORT=3010                        # optional
```

The dashboard opens on a **login screen**; sign in with `ADMIN_USER` / `ADMIN_PASS`.
(The API prints the effective credentials on startup.) This is a placeholder gate —
swap `/api/login` for a real identity source later.

### Handy scripts

| command | what |
|---|---|
| `npm run dev:all` | frontend + API together |
| `npm run db:setup` | drop & rebuild the schema (destructive) |
| `npm run db:check` | print schema + sample rows (run in a UTF-8 console for Arabic) |
| `npm test` | `node --test` — unit tests for the extraction parsers / URL helpers |
| `npm run build` | `tsc` + production `vite build` |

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

## Database

`db-setup.mjs` builds everything with `snake_case` names. Additive column changes
also go in `ensureSchema()` in `lib/extraction.mjs` (applied automatically on an
existing DB).

| table | key columns |
|-------|-------------|
| `categories` | `id`, `name_en`, `name_ar` |
| `sources` | `id`, `name_en`, `name_ar`, `region` (country code) |
| `entities` | `id`, `name_en`, `name_ar`, `region` (country code) |
| `tenders` | `id`, `tender_number`, `tndr_name_en`, `tndr_name_ar`, `country_code`, `category_id`, `entity_id`, `entity_name`, `source_id`, `publish_date`, `deadline`, `tender_price`, `tender_status`, `notice_type`, `review_state`, `attachment`, `source_url`, `confidence`, `bid_bond`, `qualifications`, `submission_location`, `description_en`, `description_ar`, `uploaded_at` |

- No `regions` table — each source/entity carries its own `region` as an ISO country code (`JO`, `SA`, `AE`, …).
- `tender_status` is a data attribute: **New / Retendering / Modified / Extended / Cancelled**.
- `review_state` is the workflow only: **Review / Approved**.
- `source_url` is set for URL-extracted tenders (`''` = uploaded file); the UI uses it to route a tender to the Images vs URL section.
- `attachment` is a relative path `data/<country>/tenders/<file>` (image) or a portal document link (URL).
- All Arabic is stored in `NVARCHAR` with `N'…'` literals / `NVarChar` params.

## Layout

```
server.mjs             Express API (auth, extraction endpoints, tender CRUD)
extract-url.mjs        Playwright + Claude URL extraction (+ SSRF guard)
lib/extraction.mjs     shared: prompt, JSON recovery, normalisation, DB read/write
db-setup.mjs           schema rebuild + demo reference data
bulk-process.mjs       dev helper: run ./tables/*.jpg through the pipeline
src/                   React + Vite dashboard (main.tsx, lib.ts, auth.ts, components)
test/                  node:test unit tests
```

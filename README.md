# TenderJo Intelligence

A bilingual tender-extraction dashboard for Arabic / mixed Arabic-English tender images.

## Run locally

1. Install Node.js 20+ and make sure SQL Server (with the **ODBC Driver 17 for SQL Server**) is running with a database named `TenderJoDB`.
2. From this folder:

```bash
npm install
npm run db:setup     # (re)creates the schema + demo categories, sources, entities
npm run dev:all      # starts Vite (frontend) + the API on http://localhost:3010
```

Open the Vite URL shown in the terminal. On Windows you can also double-click `start.bat`.

`npm run db:check` prints the schema and a few sample rows (run it in a UTF-8
console so Arabic shows correctly).

## Database

`db-setup.mjs` rebuilds everything with clean, standard `snake_case` names:

| table | key columns |
|-------|-------------|
| `categories` | `id`, `name_en`, `name_ar` |
| `sources` | `id`, `name_en`, `name_ar`, `region` (country code) |
| `entities` | `id`, `name_en`, `name_ar`, `region` (country code) |
| `tenders` | `id` (IDENTITY, starts at 1), `tender_number`, `tndr_name_en`, `tndr_name_ar`, `country_code`, `category_id`, `entity_id`, `entity_name`, `source_id`, `publish_date`, `deadline`, `tender_price`, `tender_status`, `notice_type`, `review_state`, `attachment`, `confidence`, `bid_bond`, `qualifications`, `submission_location`, `description_en`, `description_ar`, `uploaded_at` |

- There is **no `regions` table** – each source/entity carries its own `region`
  column expressed as an ISO country code (`JO`, `SA`, `AE`, …).
- `tender_status` is a data attribute: **New / Retendering / Modified / Extended / Cancelled**.
- `review_state` is the workflow only: **Review / Approved** (kept separate on purpose).
- `notice_type` holds the Arabic procurement notice type (عطاء، مناقصة، استدراج عروض اسعار، …).
- `attachment` is a relative path: `data/<countryCode>/tenders/<file>`.
- All Arabic is stored in `NVARCHAR` columns with `N'…'` literals / `NVarChar`
  parameters, so it round-trips without turning into `?`.

## AI extraction

`POST /api/extract-tenders` (multipart, `images` field + `country`, `sourceId`)
sends each image to Claude (`CLAUDE_MODEL`, default `claude-sonnet-5`), which
returns one record per tender: bilingual name, tender number, dates, price,
`tender_status`, `notice_type`, issuing entity, description, bid bond,
qualifications and submission location. If the image has no publish date, the
current date is used. The saved image is written to
`data/<countryCode>/tenders/` and its path stored in `attachment`.

Configure `.env`:

```env
CLAUDE_API_KEY=your_claude_api_key_here
CLAUDE_MODEL=claude-sonnet-5
APPROVAL_WEBHOOK_URL=          # optional external hand-off on Publish
```

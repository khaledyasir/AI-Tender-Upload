// Persistent "have we seen this page before, and did it change" fingerprint —
// shared by the scheduled scraper AND the manual URL tab / bookmark queue, so
// re-uploading the same bookmarks file (or re-running the same link) skips
// pages that haven't changed since last time instead of re-spending a Claude
// call on them. Backed by the scrape_url_state table (lib/schema.mjs).
import crypto from 'node:crypto';
import sql from 'mssql/msnodesqlv8.js';

export const urlHash = (u) => crypto.createHash('sha256').update(u).digest('hex');

export async function getPriorHash(pool, url) {
  const h = urlHash(url);
  const r = await pool.request().input('h', sql.NVarChar(64), h)
    .query('SELECT content_hash FROM scrape_url_state WHERE url_hash = @h');
  return r.recordset[0]?.content_hash || '';
}

export async function saveUrlState(pool, url, contentHash, status) {
  const h = urlHash(url);
  await pool.request()
    .input('h', sql.NVarChar(64), h)
    .input('u', sql.NVarChar(1000), url)
    .input('c', sql.NVarChar(64), contentHash)
    .input('s', sql.NVarChar(20), status)
    .query(`
      MERGE scrape_url_state AS tgt
      USING (SELECT @h AS url_hash) AS src ON tgt.url_hash = src.url_hash
      WHEN MATCHED THEN UPDATE SET content_hash = @c, last_seen_at = GETDATE(), last_status = @s, fail_count = 0
      WHEN NOT MATCHED THEN INSERT (url_hash, url, content_hash, last_status) VALUES (@h, @u, @c, @s);`);
}

// Batch lookup — used when a bookmarks file is (re-)loaded, so the queue can
// show "checked 3 days ago" per link and let the user pick a starting point
// instead of re-checking links they know are already done.
export async function getUrlStates(pool, urls) {
  if (!urls.length) return {};
  const hashes = urls.map(urlHash);
  const byHash = new Map();
  for (let at = 0; at < hashes.length; at += 1000) { // SQL Server allows ~2100 parameters per query
    const request = pool.request();
    const placeholders = hashes.slice(at, at + 1000).map((h, i) => {
      request.input(`h${i}`, sql.NVarChar(64), h);
      return `@h${i}`;
    });
    const r = await request.query(
      `SELECT url_hash, last_seen_at, last_status FROM scrape_url_state WHERE url_hash IN (${placeholders.join(',')})`,
    );
    r.recordset.forEach((row) => byHash.set(row.url_hash, row));
  }
  const out = {};
  urls.forEach((u, i) => {
    const row = byHash.get(hashes[i]);
    if (row) out[u] = { lastSeenAt: row.last_seen_at, lastStatus: row.last_status };
  });
  return out;
}

export async function bumpFail(pool, url) {
  const h = urlHash(url);
  await pool.request()
    .input('h', sql.NVarChar(64), h)
    .input('u', sql.NVarChar(1000), url)
    .query(`
      MERGE scrape_url_state AS tgt
      USING (SELECT @h AS url_hash) AS src ON tgt.url_hash = src.url_hash
      WHEN MATCHED THEN UPDATE SET last_seen_at = GETDATE(), last_status = 'failed', fail_count = fail_count + 1
      WHEN NOT MATCHED THEN INSERT (url_hash, url, last_status, fail_count) VALUES (@h, @u, 'failed', 1);`);
}

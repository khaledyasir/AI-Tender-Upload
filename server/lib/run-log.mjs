// Per-run log files on the server: one human-readable text file per scheduled
// scrape / bookmark batch / manual import. Kept forever by default; set
// LOG_RETENTION_DAYS=N to auto-delete files older than N days.
// Plain files (not DB rows) so they can be tailed, grepped and mailed as-is.
import fs from 'node:fs';
import path from 'node:path';

export const LOG_DIR = path.resolve(process.env.LOG_DIR || 'logs');
export const LOG_RETENTION_DAYS = Math.max(0, parseInt(process.env.LOG_RETENTION_DAYS || '0', 10) || 0); // 0 = keep forever

const stamp = () => new Date().toISOString().replace('T', ' ').slice(0, 19);
const safe = (s) => String(s).replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60);

/** Delete *.log older than the retention window. Returns how many were removed. */
export function purgeOldLogs() {
  let removed = 0;
  if (!LOG_RETENTION_DAYS) return 0;
  try {
    const cutoff = Date.now() - LOG_RETENTION_DAYS * 86400_000;
    for (const f of fs.readdirSync(LOG_DIR)) {
      if (!/\.(log|json)$/.test(f)) continue;
      const p = path.join(LOG_DIR, f);
      if (fs.statSync(p).mtimeMs < cutoff) { fs.unlinkSync(p); removed++; }
    }
  } catch { /* no log dir yet */ }
  return removed;
}

/**
 * Open (or append to) a run log. `id` makes the file name stable so every
 * request of one UI batch lands in the same file; omit it for a fresh file.
 * Returns log(level, msg, data?) — never throws, logging must not break a run.
 */
export function openRunLog(kind, id = '') {
  const name = id
    ? `${safe(kind)}-${safe(id)}.log`
    : `${safe(kind)}-${new Date().toISOString().replace(/[:.]/g, '-')}.log`;
  const file = path.join(LOG_DIR, name);
  try { fs.mkdirSync(LOG_DIR, { recursive: true }); } catch { /* ignore */ }
  const log = (level, msg, data) => {
    const extra = data === undefined ? '' : ' ' + (typeof data === 'string' ? data : JSON.stringify(data));
    try { fs.appendFileSync(file, `${stamp()} ${level.padEnd(5)} ${msg}${extra}\n`); } catch { /* ignore */ }
  };
  log.file = file;
  log.fileName = name;
  return log;
}

/** Save a finished batch's per-link summary next to its text log. Returns the file name. */
export function saveRunSummary(runId, summary) {
  const name = `batch-summary-${safe(runId)}.json`;
  fs.mkdirSync(LOG_DIR, { recursive: true });
  fs.writeFileSync(path.join(LOG_DIR, name), JSON.stringify(summary, null, 2));
  return name;
}

export const listLogs = () => {
  try {
    return fs.readdirSync(LOG_DIR).filter((f) => /\.(log|json)$/.test(f)).map((f) => {
      const s = fs.statSync(path.join(LOG_DIR, f));
      return { name: f, bytes: s.size, modified: s.mtime.toISOString() };
    }).sort((a, b) => b.modified.localeCompare(a.modified));
  } catch { return []; }
};

/** Absolute path of a log by name, or null (blocks path traversal). */
export const logPath = (name) => {
  if (!/^[A-Za-z0-9._-]+\.(log|json)$/.test(name || '')) return null;
  const p = path.join(LOG_DIR, name);
  return fs.existsSync(p) ? p : null;
};

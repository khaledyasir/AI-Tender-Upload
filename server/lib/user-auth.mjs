// Password hashing + role permission checks for the multi-user system.
// Node's built-in scrypt, no new dependency for something this small.
import crypto from 'node:crypto';
import sql from 'mssql/msnodesqlv8.js';

// read < write < delete/admin. Kept to three tiers on purpose, "read write
// remove" maps directly onto viewer/editor/admin, and a flatter model is
// easier to audit than a bespoke per-resource permission matrix.
export const ROLE_RANK = { viewer: 1, editor: 2, admin: 3 };
export const ROLES = Object.keys(ROLE_RANK);

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

// Constant-time compare (crypto.timingSafeEqual), a naive === leaks how many
// leading bytes matched via response timing.
export function verifyPassword(password, salt, hash) {
  if (!salt || !hash) return false;
  const check = crypto.scryptSync(password, salt, 64);
  let stored;
  try { stored = Buffer.from(hash, 'hex'); } catch { return false; }
  return check.length === stored.length && crypto.timingSafeEqual(check, stored);
}

// Bootstrap admin from ADMIN_USER/ADMIN_PASS (.env), only when the users
// table is completely empty, this is what keeps `git clone && npm install &&
// npm run dev:all` able to log in on a brand-new database. Every other
// account is created afterward through the admin's "Manage users" page and
// lives only in the DB, not in .env.
export async function seedAdminUser(pool) {
  const r = await pool.request().query('SELECT COUNT(*) AS n FROM users');
  if (Number(r.recordset[0].n) > 0) return;
  const username = process.env.ADMIN_USER || 'admin';
  const password = process.env.ADMIN_PASS || 'tenderjo2026';
  const { salt, hash } = hashPassword(password);
  await pool.request()
    .input('u', sql.NVarChar(50), username)
    .input('h', sql.NVarChar(200), hash)
    .input('s', sql.NVarChar(64), salt)
    .query(
      `INSERT INTO users (username, password_hash, password_salt, role, created_by) ` +
      `VALUES (@u, @h, @s, 'admin', 'system')`,
    );
}

// Express middleware factory, requires the auth middleware (which sets
// req.user = { id, username, role }) to have already run.
export function requireRole(minRole) {
  const minRank = ROLE_RANK[minRole] || 99;
  return (req, res, next) => {
    const rank = ROLE_RANK[req.user?.role] || 0;
    if (rank < minRank) return res.status(403).json({ error: 'Insufficient permissions for this action' });
    next();
  };
}

// ── Per-user country access ────────────────────────────────────────────────
// Stored as 'JO,PS'. An empty list means "every country". Admins are never restricted.
export const parseCountries = (v) =>
  [...new Set(String(v || '').split(',').map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)))];
export const cleanCountries = (v) =>
  parseCountries(Array.isArray(v) ? v.join(',') : v);

/** The countries a signed-in user is limited to ([] = no limit). */
export const allowedCountries = (user) => (user?.role === 'admin' ? [] : user?.countries || []);
export const mayUseCountry = (user, code) => {
  const list = allowedCountries(user);
  return !list.length || list.includes(String(code || '').toUpperCase());
};

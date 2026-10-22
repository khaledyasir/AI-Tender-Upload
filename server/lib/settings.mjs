// Settings an admin can change from the website (Profile menu > Settings), saved in config/settings.json next to the app.
// A plain file on purpose: it needs no database permissions and survives a restart. The .env values (MAX_PARALLEL_LINKS ...)
// are only the starting defaults; once an admin saves a number here, that number wins.
import fs from 'node:fs';
import path from 'node:path';

export const LIMITS = {
  maxParallelLinks: { env: 'MAX_PARALLEL_LINKS', fallback: 3, min: 1, max: 12 },
  maxPerHost: { env: 'MAX_PER_HOST', fallback: 2, min: 1, max: 6 },
  // Facebook / Instagram links share one signed-in account. Their page loads are spaced out no matter how many run
  // together (see paced() in lib/social.mjs), so a few at once is safe and much faster than one at a time.
  maxSocialLinks: { env: 'MAX_SOCIAL_LINKS', fallback: 3, min: 1, max: 6 },
  claudeConcurrency: { env: 'CLAUDE_CONCURRENCY', fallback: 6, min: 1, max: 20 },
  // The website in front of the app (IIS) cuts a request off after about 2 minutes, so a link must answer before that.
  linkBudgetSeconds: { env: 'LINK_BUDGET_SECONDS', fallback: 110, min: 30, max: 600 },
};

const clamp = (v, { min, max }) => Math.min(max, Math.max(min, Math.round(Number(v))));

/** Keep only known keys with sensible whole numbers; anything else is ignored. */
export function cleanSettings(input) {
  const out = {};
  for (const [key, def] of Object.entries(LIMITS)) {
    const v = input?.[key];
    if (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))) out[key] = clamp(v, def);
  }
  return out;
}

export const defaultSettings = () => {
  const d = {};
  for (const [key, def] of Object.entries(LIMITS)) d[key] = clamp(parseInt(process.env[def.env] || '', 10) || def.fallback, def);
  return d;
};

const file = path.join(process.cwd(), 'config', 'settings.json');
let saved = {};
try { saved = cleanSettings(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { /* no file yet, or unreadable: use the defaults */ }

export const getSettings = () => ({ ...defaultSettings(), ...saved });

export function saveSettings(patch) {
  saved = { ...saved, ...cleanSettings(patch) };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(saved, null, 2));
  return getSettings();
}

/** Forget what an admin saved and go back to the .env / built-in numbers. */
export function resetSettings() {
  saved = {};
  try { fs.rmSync(file, { force: true }); } catch { /* nothing to remove */ }
  return getSettings();
}

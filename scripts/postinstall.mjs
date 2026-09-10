// Runs automatically after `npm install`. Two conveniences so a fresh clone is
// one `npm install` away from running:
//   1. copy .env.example -> .env (if missing) so config keys are ready to edit
//   2. download the Chromium build Playwright needs for URL extraction
// Both are best-effort — a failure here never fails the install.

import { existsSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = dirname(dirname(fileURLToPath(import.meta.url)));

// 1. .env
try {
  const env = join(root, '.env');
  const example = join(root, '.env.example');
  if (!existsSync(env) && existsSync(example)) {
    copyFileSync(example, env);
    console.log('postinstall: created .env from .env.example — add your CLAUDE_API_KEY');
  }
} catch (err) {
  console.warn('postinstall: could not create .env —', err.message);
}

// 2. Playwright Chromium
if (process.env.SKIP_PLAYWRIGHT_DOWNLOAD || process.env.CI) {
  console.log('postinstall: skipping Playwright browser download');
} else {
  console.log('postinstall: downloading Chromium for Playwright (first run only)…');
  const r = spawnSync('npx', ['playwright', 'install', 'chromium'], {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (r.status !== 0) {
    console.warn(
      'postinstall: Playwright browser download did not finish. Run it manually when ready:\n' +
      '  npx playwright install chromium',
    );
  }
}

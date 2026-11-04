// Admin "Update the server": `git pull` in the app folder from the website, instead of a remote desktop session.
// The repo's .githooks/post-merge then does the rest (npm install if packages changed, rebuild the UI, restart the app), but a
// restart kills this very process, so the pull runs DETACHED, writing to a log file, and the page reads that file afterwards.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { LOG_DIR } from './run-log.mjs';

const ROOT = process.cwd();
const STATE = path.join(LOG_DIR, 'update-state.json');
const git = (args, timeout = 20000) =>
  new Promise((resolve) => {
    execFile('git', args, { cwd: ROOT, timeout, windowsHide: true }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || '').trim(), err: String(stderr || err?.message || '').trim() }));
  });

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return null; } };
const tail = (file, lines = 80) => {
  try { return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).slice(-lines).join('\n'); } catch { return ''; }
};

/** Where the app folder is now, and (with check) whether the remote has newer commits. Never throws. */
export async function updateStatus({ check = false } = {}) {
  const inside = await git(['rev-parse', '--is-inside-work-tree']);
  if (!inside.ok || inside.out !== 'true') return { available: false, reason: 'This folder is not a git checkout, so it cannot be updated from here.' };
  if (check) await git(['fetch', '--quiet'], 30000);
  const [head, branch, subject, behind, dirty] = await Promise.all([
    git(['rev-parse', '--short', 'HEAD']),
    git(['rev-parse', '--abbrev-ref', 'HEAD']),
    git(['log', '-1', '--format=%s']),
    git(['rev-list', '--count', 'HEAD..@{u}']),
    git(['status', '--porcelain', '--untracked-files=no']),
  ]);
  const st = readState();
  const running = !!(st && st.pid && alive(st.pid) && !st.finishedAt);
  const hooks = (await git(['config', 'core.hooksPath'])).out;
  return {
    available: true,
    commit: head.out,
    branch: branch.out,
    subject: subject.out,
    behind: behind.ok ? Number(behind.out) || 0 : null, // null = no upstream configured / not fetched
    changedFiles: dirty.out ? dirty.out.split(/\r?\n/).slice(0, 10) : [], // local edits make a pull refuse
    hooksOn: /\.githooks/.test(hooks), // without the hook a pull only fetches code: no install, no build, no restart
    running,
    startedAt: st?.startedAt || '',
    by: st?.by || '',
    log: st?.log ? { name: st.log, tail: tail(path.join(LOG_DIR, st.log)) } : null,
  };
}

/** Start `git pull --ff-only` detached. Returns { started } or { error }. */
export async function startUpdate(username) {
  const status = await updateStatus();
  if (!status.available) return { error: status.reason };
  if (status.running) return { error: 'An update is already running. Wait for it to finish.' };
  if (status.changedFiles.length) return { error: `The server folder has local changes that a pull would overwrite (${status.changedFiles.join('; ')}). Fix them on the server first.` };
  fs.mkdirSync(LOG_DIR, { recursive: true });
  const name = `update-${new Date().toISOString().replace(/[:.]/g, '-')}.log`;
  const fd = fs.openSync(path.join(LOG_DIR, name), 'a');
  fs.writeSync(fd, `${new Date().toISOString()} update started by ${username}, was at ${status.commit} (${status.branch})\n$ git pull --ff-only\n`);
  const child = spawn('git', ['pull', '--ff-only'], { cwd: ROOT, detached: true, stdio: ['ignore', fd, fd], windowsHide: true });
  const state = { pid: child.pid, startedAt: new Date().toISOString(), by: username, log: name, from: status.commit };
  fs.writeFileSync(STATE, JSON.stringify(state));
  child.on('exit', (code) => {
    try { fs.appendFileSync(path.join(LOG_DIR, name), `\n${new Date().toISOString()} git pull finished (exit code ${code})\n`); } catch { /* ignore */ }
    try { fs.writeFileSync(STATE, JSON.stringify({ ...state, finishedAt: new Date().toISOString(), code })); } catch { /* ignore */ }
  });
  child.on('error', (err) => { // e.g. git is not on the PATH of the service this app runs as
    try { fs.appendFileSync(path.join(LOG_DIR, name), `\n${new Date().toISOString()} could not start git: ${err.message}\n`); fs.writeFileSync(STATE, JSON.stringify({ ...state, finishedAt: new Date().toISOString(), code: -1 })); } catch { /* ignore */ }
  });
  child.unref();
  return { started: true, log: name };
}

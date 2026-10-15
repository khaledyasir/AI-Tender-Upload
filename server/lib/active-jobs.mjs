// Links being extracted right now, keyed by the id the page generated for each one. Lets Stop cancel a link by name
// even when a reverse proxy in front of the server does not pass on the closed connection.
const jobs = new Map();
const MAX_JOBS = 500; // a runaway client cannot grow this without bound

export function registerJob(id, controller) {
  if (!id) return;
  if (jobs.size >= MAX_JOBS) jobs.delete(jobs.keys().next().value);
  jobs.set(id, controller);
}
export function finishJob(id) { jobs.delete(id); }
/** Abort the job if it is still running. Returns whether there was one. */
export function cancelJob(id) {
  const c = jobs.get(String(id || ''));
  if (!c) return false;
  c.abort();
  jobs.delete(String(id));
  return true;
}
export const activeJobCount = () => jobs.size;

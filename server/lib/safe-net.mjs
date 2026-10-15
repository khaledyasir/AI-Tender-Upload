// SSRF defences for everything that fetches a URL on a user's behalf.
//
// The old check ("resolve the host, reject private IPs, THEN let the library
// connect") has a gap: the library resolves the name again, and a hostile DNS
// server can answer differently the second time (DNS rebinding) — public IP for
// the check, 127.0.0.1 / 169.254.169.254 for the connection. The fix is to do the
// check INSIDE the connection's own DNS lookup (safeLookup), so the address that
// was validated is the address that is connected to.
import net from 'node:net';
import http from 'node:http';
import https from 'node:https';
import { promises as dns } from 'node:dns';
import dnsCb from 'node:dns';

export const unbracket = (h) => String(h).replace(/^\[/, '').replace(/\]$/, '');

// Expand an IPv6 literal to 8 numeric groups (null if it isn't one). Handles "::" and a dotted IPv4 tail.
function expandV6(ip) {
  if (!net.isIPv6(ip)) return null;
  let s = ip.toLowerCase().split('%')[0];
  const tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (tail) {
    const [a, b, c, d] = tail[1].split('.').map(Number);
    s = s.slice(0, -tail[1].length) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16);
  }
  const [head, rest] = s.split('::');
  const h = head ? head.split(':') : [];
  const r = rest === undefined ? [] : rest ? rest.split(':') : [];
  const fill = rest === undefined ? [] : Array(8 - h.length - r.length).fill('0');
  return [...h, ...fill, ...r].map((g) => parseInt(g || '0', 16));
}

export function isBlockedIp(ip) {
  // IPv4-mapped (::ffff:a.b.c.d or ::ffff:7f00:1) and IPv4-compatible (::a.b.c.d) → judge the embedded IPv4
  const g = expandV6(ip);
  if (g && g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0) && !(g[5] === 0 && g[6] === 0 && g[7] <= 1)) {
    return isBlockedIp(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
  }
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 ||
      (a === 169 && b === 254) ||           // link-local / metadata
      (a === 172 && b >= 16 && b <= 31) ||  // private
      (a === 192 && b === 168) ||           // private
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      a >= 224                              // multicast / reserved
    );
  }
  const x = (ip || '').toLowerCase();
  return (
    x === '::' || x === '::1' ||
    x.startsWith('fe80:') || x.startsWith('fc') || x.startsWith('fd') ||
    x.startsWith('::ffff:127.') || x.startsWith('::ffff:10.') ||
    x.startsWith('::ffff:169.254.') || x.startsWith('::ffff:192.168.') ||
    x.startsWith('::ffff:172.') || x.startsWith('::ffff:0.')
  );
}

/** Early, friendly check on a URL (good error messages). NOT sufficient alone — see safeLookup. */
export async function assertFetchableUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error('not a valid URL'); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('only http(s) URLs are allowed');
  const host = unbracket(u.hostname);
  if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(host))
    throw new Error(`internal host "${host}" is not allowed`);
  let addrs;
  if (net.isIP(host)) addrs = [{ address: host }];
  else {
    try { addrs = await dns.lookup(host, { all: true }); }
    catch { throw new Error(`could not resolve host "${host}"`); }
  }
  for (const { address } of addrs) {
    if (isBlockedIp(address)) throw new Error(`host "${host}" resolves to a blocked address (${address})`);
  }
}

// Node never calls `lookup` for an IP-literal host, so literals must be checked directly.
const literalBlocked = (host) => {
  const h = unbracket(host);
  return net.isIP(h) !== 0 && isBlockedIp(h);
};

/**
 * Drop-in `lookup` for net / http(s): resolves, rejects any private/loopback/
 * link-local answer, and hands back only validated addresses — so the socket can
 * never connect to something other than what was checked.
 */
export function safeLookup(hostname, options, cb) {
  if (typeof options === 'function') { cb = options; options = {}; }
  const h = unbracket(hostname);
  if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(h))
    return cb(new Error(`internal host "${h}" is not allowed`));
  dnsCb.lookup(h, { all: true, family: options?.family || 0 }, (err, addrs) => {
    if (err) return cb(err);
    const bad = addrs.find((a) => isBlockedIp(a.address));
    if (bad) return cb(new Error(`host "${h}" resolves to a blocked address (${bad.address})`));
    if (options?.all) return cb(null, addrs);
    cb(null, addrs[0].address, addrs[0].family);
  });
}

// TLS is ALWAYS verified. Some small government portals have broken certificates; the
// operator can opt specific hosts out with TLS_INSECURE_HOSTS=host1.jo,host2.jo.gov.jo
// (exact hostnames, case-insensitive). Nothing is downgraded automatically.
const insecureHosts = () => new Set((process.env.TLS_INSECURE_HOSTS || '').toLowerCase().split(',').map((h) => h.trim()).filter(Boolean));
export const isInsecureHost = (url) => { try { return insecureHosts().has(new URL(url).hostname.toLowerCase()); } catch { return false; } };

/** GET with pinned DNS (no redirects — the caller loops, re-checking each hop). */
export function safeGet(url, opts = {}) {
  return safeGetOnce(url, { ...opts, insecure: isInsecureHost(url) });
}

// maxBytes aborts the download as soon as it is exceeded (never buffer an unbounded body);
// the overall deadline stops a server that drips bytes forever.
function safeGetOnce(url, { headers = {}, timeoutMs = 30000, insecure = false, maxBytes = 25 * 1024 * 1024, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('cancelled'));
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return reject(new Error('only http(s) URLs are allowed'));
    if (literalBlocked(u.hostname)) return reject(new Error(`blocked address (${u.hostname})`));
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method: 'GET', headers, lookup: safeLookup, timeout: timeoutMs, rejectUnauthorized: !insecure }, (res) => {
      if (Number(res.headers['content-length'] || 0) > maxBytes) return req.destroy(new Error('file too large'));
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > maxBytes) return req.destroy(new Error('file too large'));
        chunks.push(c);
      });
      res.on('end', () => { clearTimeout(deadline); resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }); });
      res.on('error', reject);
    });
    const deadline = setTimeout(() => req.destroy(new Error('timeout')), timeoutMs * 2);
    req.on('close', () => { clearTimeout(deadline); signal?.removeEventListener('abort', onAbort); });
    const onAbort = () => req.destroy(new Error('cancelled'));
    signal?.addEventListener('abort', onAbort, { once: true });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

// ── Egress proxy for the browser ────────────────────────────────────────────
// Chromium resolves names itself, so a route-level check has the same rebinding
// gap. Pointing the browser at this local proxy makes EVERY page, frame, redirect
// and XHR connect through safeLookup. HTTPS is a CONNECT tunnel (TLS stays end-to-
// end between browser and site; the proxy only chooses the validated IP).
const BLOCKED_PORTS = new Set([22, 23, 25, 110, 135, 139, 143, 445, 1433, 3306, 3389, 5432, 6379, 9200, 27017]);

export function startEgressProxy() {
  return new Promise((resolve, reject) => {
    let open = 0; // concurrent tunnels/requests — a runaway page must not exhaust sockets
    const MAX_OPEN = 256;
    const server = http.createServer((req, res) => {
      if (open >= MAX_OPEN) { res.writeHead(503).end(); return; }
      open++; res.on('close', () => { open--; });
      // plain-HTTP request: absolute-form URL
      let u;
      try { u = new URL(req.url); } catch { res.writeHead(400).end(); return; }
      if (u.protocol !== 'http:' || BLOCKED_PORTS.has(Number(u.port || 80)) || literalBlocked(u.hostname)) { res.writeHead(403).end('blocked'); return; }
      const headers = { ...req.headers };
      delete headers['proxy-connection'];
      const up = http.request(
        { host: u.hostname, port: u.port || 80, path: u.pathname + u.search, method: req.method, headers, lookup: safeLookup, timeout: 45000 },
        (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); },
      );
      up.on('timeout', () => up.destroy());
      up.on('error', () => { if (!res.headersSent) res.writeHead(403); res.end('blocked'); });
      req.pipe(up);
    });
    server.on('upgrade', (req, socket) => socket.destroy()); // plain ws:// — not needed for tender pages
    server.on('connect', (req, client, head) => {
      const m = /^(\[[^\]]+\]|[^:]+):(\d+)$/.exec(req.url || '');
      if (open >= MAX_OPEN) { client.end('HTTP/1.1 503 Service Unavailable\r\n\r\n'); return; }
      if (!m || BLOCKED_PORTS.has(Number(m[2])) || literalBlocked(m[1])) { client.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
      const up = net.connect({ host: unbracket(m[1]), port: Number(m[2]), lookup: safeLookup }, () => {
        client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head?.length) up.write(head);
        up.pipe(client);
        client.pipe(up);
      });
      open++;
      let done = false;
      const release = () => { if (!done) { done = true; open--; } };
      up.on('close', release);
      up.setTimeout(60000, () => up.destroy());
      up.on('error', () => client.end('HTTP/1.1 403 Forbidden\r\n\r\n'));
      client.on('error', () => up.destroy());
      client.on('close', () => up.destroy());
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, close: () => server.close() }));
    server.unref();
  });
}

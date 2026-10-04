import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { safeLookup, safeGet, startEgressProxy, isBlockedIp } from '../server/lib/safe-net.mjs';

const lookup = (h, o = {}) => new Promise((res) => safeLookup(h, o, (err, a) => res({ err, a })));

test('safeLookup: refuses loopback / private answers, allows public', async () => {
  assert.ok((await lookup('localhost')).err);
  assert.ok((await lookup('127.0.0.1')).err);
  assert.ok((await lookup('169.254.169.254')).err);
  assert.ok((await lookup('10.1.2.3', { all: true })).err);
  assert.equal((await lookup('1.1.1.1')).err, null);
});

test('isBlockedIp: IPv4-mapped private ranges', () => {
  assert.ok(isBlockedIp('::ffff:172.16.0.1'));
  assert.ok(isBlockedIp('::ffff:127.0.0.1'));
  assert.equal(isBlockedIp('8.8.8.8'), false);
});

test('isBlockedIp: hex-mapped / compatible IPv6 forms of private IPv4', () => {
  for (const ip of ['::ffff:7f00:1', '::ffff:a00:1', '::ffff:a9fe:a9fe', '::7f00:1', '::ffff:c0a8:101', '0:0:0:0:0:ffff:7f00:1', '::1', '::'])
    assert.ok(isBlockedIp(ip), ip);
  assert.equal(isBlockedIp('::ffff:808:808'), false); // 8.8.8.8
  assert.equal(isBlockedIp('2606:4700::1111'), false);
});

test('bracketed IPv6 literals are refused by safeGet and the proxy', async () => {
  await assert.rejects(safeGet('http://[::1]:9/'), /blocked/i);
  await assert.rejects(safeGet('http://[::ffff:7f00:1]:9/'), /blocked/i);
  const proxy = await startEgressProxy();
  const line = await new Promise((res) => {
    const c = net.connect(proxy.port, '127.0.0.1', () => c.write('CONNECT [::1]:80 HTTP/1.1\r\nHost: [::1]:80\r\n\r\n'));
    c.once('data', (d) => { res(d.toString().split('\r\n')[0]); c.destroy(); });
  });
  assert.match(line, /403/);
  proxy.close();
});

test('egress proxy: refuses to reach a loopback server (plain HTTP and CONNECT)', async () => {
  let hit = false;
  const target = http.createServer((q, s) => { hit = true; s.end('secret'); }).listen(0, '127.0.0.1');
  await new Promise((r) => target.once('listening', r));
  const tport = target.address().port;
  const proxy = await startEgressProxy();

  // plain HTTP through the proxy
  const status = await new Promise((res, rej) => {
    http.request({ host: '127.0.0.1', port: proxy.port, path: `http://127.0.0.1:${tport}/`, headers: { host: `127.0.0.1:${tport}` } }, (r) => { r.resume(); res(r.statusCode); }).on('error', rej).end();
  });
  assert.equal(status, 403);

  // CONNECT tunnel to the loopback server
  const line = await new Promise((res) => {
    const c = net.connect(proxy.port, '127.0.0.1', () => c.write(`CONNECT 127.0.0.1:${tport} HTTP/1.1\r\nHost: 127.0.0.1:${tport}\r\n\r\n`));
    c.once('data', (d) => { res(d.toString().split('\r\n')[0]); c.destroy(); });
  });
  assert.match(line, /403/);
  assert.equal(hit, false, 'the loopback server must never be contacted');
  proxy.close(); target.close();
});

test('safeGet: rejects a loopback URL', async () => {
  await assert.rejects(safeGet('http://127.0.0.1:9/'), /blocked|internal/i);
});

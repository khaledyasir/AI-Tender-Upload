import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { linksInText, linksFromBuffer } from '../server/lib/links-from-file.mjs';

// Tiny ZIP writer (deflate) so the xlsx/docx paths are tested against a real archive layout.
function makeZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of Object.entries(entries)) {
    const nameBuf = Buffer.from(name);
    const raw = Buffer.from(content);
    const comp = zlib.deflateRawSync(raw);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nameBuf.length, 26);
    locals.push(lh, nameBuf, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);
    offset += 30 + nameBuf.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(Object.keys(entries).length, 8); eocd.writeUInt16LE(Object.keys(entries).length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

test('linksInText: trims punctuation, decodes entities, dedupes, drops schema noise', () => {
  const t = 'See https://a.jo/tenders?x=1&amp;y=2, and (https://b.gov.jo/page). Again https://a.jo/tenders?x=1&y=2 http://www.w3.org/1999/xhtml mailto:x@y.com ftp://z.com/f';
  assert.deepEqual(linksInText(t), ['https://a.jo/tenders?x=1&y=2', 'https://b.gov.jo/page']);
  assert.deepEqual(linksInText('no links here'), []);
});

test('csv / html / plain text', () => {
  const csv = 'name,url\nMOPW,"https://mopw.gov.jo/tenders"\nGTD,https://gtd.gov.jo/list;\n';
  assert.deepEqual(linksFromBuffer(Buffer.from(csv), 'x.csv').links, ['https://mopw.gov.jo/tenders', 'https://gtd.gov.jo/list']);
  const html = `<DL><DT><A HREF="https://one.jo/a">One</A><DT><A href='https://two.jo/b?q=1&amp;r=2'>Two</A><A HREF="/relative">no</A></DL>`;
  const r = linksFromBuffer(Buffer.from(html), 'bookmarks.html');
  assert.equal(r.kind, 'text');
  assert.deepEqual(r.links, ['https://one.jo/a', 'https://two.jo/b?q=1&r=2']);
});

test('utf-16 text with a BOM', () => {
  const buf = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('url\r\nhttps://utf16.jo/p\r\n', 'utf16le')]);
  assert.deepEqual(linksFromBuffer(buf, 'u.txt').links, ['https://utf16.jo/p']);
});

test('xlsx: shared strings AND cell hyperlinks (stored in .rels), schema URLs ignored', () => {
  const zip = makeZip({
    '[Content_Types].xml': '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>',
    'xl/sharedStrings.xml': '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><si><t>https://shared.jo/list</t></si><si><t>Click here</t></si></sst>',
    'xl/worksheets/_rels/sheet1.xml.rels': '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://linked.jo/tender?a=1&amp;b=2" TargetMode="External"/></Relationships>',
    'xl/media/image1.png': 'https://not-scanned.jo/',
  });
  const r = linksFromBuffer(zip, 'sheet.xlsx');
  assert.equal(r.kind, 'zip');
  assert.deepEqual(r.links.sort(), ['https://linked.jo/tender?a=1&b=2', 'https://shared.jo/list']);
});

test('docx text', () => {
  const zip = makeZip({ 'word/document.xml': '<w:document><w:t>Portal: https://docx.jo/home</w:t></w:document>' });
  assert.deepEqual(linksFromBuffer(zip, 'a.docx').links, ['https://docx.jo/home']);
});

test('pdf: plain URI annotation and a Flate-compressed stream', () => {
  const body = Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj<</A<</S/URI/URI(https://plain.jo/x)>>>>endobj\n2 0 obj<</Length 99>>stream\n'),
    zlib.deflateSync(Buffer.from('<</S/URI/URI(https://compressed.jo/y)>>')),
    Buffer.from('\nendstream endobj\n%%EOF'),
  ]);
  const r = linksFromBuffer(body, 'a.pdf');
  assert.equal(r.kind, 'pdf');
  assert.deepEqual(r.links.sort(), ['https://compressed.jo/y', 'https://plain.jo/x']);
});

test('old binary formats: 8-bit and UTF-16 strings; garbage yields nothing', () => {
  const bin = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]), Buffer.from('xx https://ascii.jo/a xx'), Buffer.from([0, 0]), Buffer.from('https://wide.jo/b', 'utf16le')]);
  assert.deepEqual(linksFromBuffer(bin, 'old.xls').links.sort(), ['https://ascii.jo/a', 'https://wide.jo/b']);
  assert.deepEqual(linksFromBuffer(Buffer.from([0, 1, 2, 3, 255, 254, 0, 0]), 'junk.bin').links, []);
});

test('a corrupt zip does not throw', () => {
  const bad = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40, 7)]);
  assert.deepEqual(linksFromBuffer(bad, 'bad.xlsx').links, []);
});

import { inspectFile } from '../server/lib/links-from-file.mjs';

test('inspectFile explains why a file cannot be imported', () => {
  const code = (buf, name = 'f') => inspectFile(buf, name).problem;
  assert.equal(code(Buffer.alloc(0)), 'empty');
  assert.equal(code(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0])), 'image');
  assert.equal(code(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])), 'image');
  assert.equal(code(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypmp42')])), 'media');
  assert.equal(code(Buffer.from('MZ\x90\x00\x03', 'latin1')), 'executable');
  assert.equal(code(Buffer.from('Rar!\x1a\x07\x00', 'latin1')), 'archive');
  // a ZIP that is neither an Office file nor readable
  assert.equal(code(Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(40, 7)])), 'corrupt');
  assert.equal(code(makeZip({ 'photos/a.jpg': 'x', 'readme.md': 'nothing here' })), 'archive');
  // password-protected Office file = OLE2 container holding EncryptedPackage
  assert.equal(code(Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 0, 0]), Buffer.from('EncryptedPackage', 'utf16le')])), 'encrypted');
  assert.equal(code(Buffer.from('%PDF-1.6\n1 0 obj<</Encrypt 5 0 R>>endobj')), 'encrypted');
  // readable but no links
  assert.equal(code(Buffer.from('just words, example.com and a@b.com')), 'no_links');
  assert.equal(code(makeZip({ 'xl/sharedStrings.xml': '<sst><t>nothing</t></sst>', '[Content_Types].xml': '<Types/>' })), 'no_links');
  assert.equal(code(Buffer.from('%PDF-1.4\nhello')), 'no_links');
  // unknown binary
  assert.equal(code(Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 0, 0])), 'unsupported');
  // success has no problem
  assert.equal(inspectFile(Buffer.from('https://ok.jo/x'), 'a.txt').problem, undefined);
});

test('zip bomb: total decompression is capped across entries, and unread entries are never unpacked', () => {
  const MB = 1024 * 1024;
  // 9 entries x 8 MB of zeros (tiny once compressed) = 72 MB > the 64 MB budget; the link sits in the LAST entry
  const entries = {};
  for (let i = 0; i < 9; i++) entries[`xl/worksheets/sheet${i}.xml`] = Buffer.alloc(8 * MB, 0x20);
  entries['xl/sharedStrings.xml'] = '<t>https://after-the-budget.jo/x</t>';
  const zip = makeZip(entries);
  assert.ok(zip.length < 200 * 1024, 'the archive itself is small');
  const t0 = Date.now();
  const r = linksFromBuffer(zip, 'bomb.xlsx');
  assert.deepEqual(r.links, [], 'stopped once the budget was spent');
  assert.ok(Date.now() - t0 < 5000);
  // media entries are not decompressed at all, so a huge image cannot cost anything
  const withMedia = makeZip({ 'xl/media/huge.png': Buffer.alloc(60 * MB, 1), 'xl/sharedStrings.xml': '<t>https://found.jo/ok</t>' });
  assert.deepEqual(linksFromBuffer(withMedia, 'a.xlsx').links, ['https://found.jo/ok']);
  // and an entry that declares more than the per-entry cap is skipped outright
  const big = makeZip({ 'xl/sharedStrings.xml': Buffer.alloc(30 * MB, 0x20) });
  assert.deepEqual(linksFromBuffer(big, 'big.xlsx').links, []);
});

test('cap bypass: entries whose header lies about their size are still charged to the budget', () => {
  const MB = 1024 * 1024;
  const comp = zlib.deflateRawSync(Buffer.alloc(30 * MB, 0x20)); // inflates to 30 MB, over the 25 MB per-entry cap
  const name = Buffer.from('xl/worksheets/s.xml');
  const locals = [];
  const central = [];
  let offset = 0;
  const N = 300;
  for (let i = 0; i < N; i++) {
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(10, 22); lh.writeUInt16LE(name.length, 26);
    locals.push(lh, name, comp);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(10, 24); // declared size: 10 bytes (a lie)
    ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += 30 + name.length + comp.length;
  }
  const cd = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(N, 8); eocd.writeUInt16LE(N, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  const zip = Buffer.concat([...locals, cd, eocd]);
  const t0 = Date.now();
  assert.deepEqual(linksFromBuffer(zip, 'liar.xlsx').links, []);
  // 64 MB budget / 25 MB per failed entry => ~3 attempts, not 300 (which would take tens of seconds)
  assert.ok(Date.now() - t0 < 4000, `took ${Date.now() - t0} ms`);
});

test('cpu: millions of repeated links do not buy unlimited work', () => {
  const t0 = Date.now();
  const r = linksInText('http://a.example.com/x '.repeat(2_000_000));
  assert.deepEqual(r, ['http://a.example.com/x']);
  assert.ok(Date.now() - t0 < 2500, `took ${Date.now() - t0} ms`);
});

test('cap bypass: truncated PDF streams (valid header, cut off mid-way) are charged for the work they cause', () => {
  const MB = 1024 * 1024;
  const full = zlib.deflateSync(Buffer.alloc(30 * MB, 0x20));
  const truncated = full.subarray(0, Math.floor(full.length * 0.6)); // inflates ~18 MB, then fails with Z_BUF_ERROR
  const parts = [Buffer.from('%PDF-1.4\n')];
  for (let i = 0; i < 1500; i++) parts.push(Buffer.from('1 0 obj<<>>stream\n'), truncated, Buffer.from('\nendstream endobj\n'));
  parts.push(Buffer.from('2 0 obj<<>>stream\n'), zlib.deflateSync(Buffer.from('<</URI(https://last-stream.jo/x)>>')), Buffer.from('\nendstream endobj\n%%EOF'));
  const pdf = Buffer.concat(parts);
  const t0 = Date.now();
  const r = linksFromBuffer(pdf, 'trunc.pdf');
  assert.deepEqual(r.links, [], 'the budget ran out before the last stream');
  assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
});

test('pdf: non-zlib streams (images, fonts) cost nothing, so real PDFs still work', () => {
  const parts = [Buffer.from('%PDF-1.4\n')];
  for (let i = 0; i < 200; i++) parts.push(Buffer.from('1 0 obj<<>>stream\n'), Buffer.alloc(50000, 0xab), Buffer.from('\nendstream endobj\n')); // DCT-like blobs
  parts.push(Buffer.from('2 0 obj<<>>stream\n'), zlib.deflateSync(Buffer.from('<</URI(https://after-images.jo/ok)>>')), Buffer.from('\nendstream endobj\n%%EOF'));
  assert.deepEqual(linksFromBuffer(Buffer.concat(parts), 'imgs.pdf').links, ['https://after-images.jo/ok']);
});

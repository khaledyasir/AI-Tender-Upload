import test from 'node:test';
import assert from 'node:assert/strict';
import { sniffType } from '../server/extract-url.mjs';

const b = (...x) => Buffer.from(x);
test('sniffType: reads real type from bytes, not the server header', () => {
  assert.equal(sniffType(Buffer.from('%PDF-1.7 ...'), 'text/html').ext, 'pdf');
  assert.equal(sniffType(b(0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0)).ext, 'jpg');
  assert.equal(sniffType(b(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0)).ext, 'png');
  assert.equal(sniffType(Buffer.from('RIFF....WEBPVP8 ')).ext, 'webp');
});
test('sniffType: HTML error page served as a file is rejected; zip needs a doc extension', () => {
  assert.equal(sniffType(Buffer.from('<html><body>Not found</body></html>'), 'application/pdf', 'x.pdf'), null);
  assert.equal(sniffType(b(0x50, 0x4b, 3, 4, 0, 0, 0, 0, 0, 0, 0, 0), '', 'https://x/t.docx?id=1').ext, 'docx');
  assert.equal(sniffType(b(0x50, 0x4b, 3, 4, 0, 0, 0, 0, 0, 0, 0, 0), '', 'https://x/t.bin'), null);
});

// Reads a PDF page by page in a throw-away Chromium with NO network: the page's text layer, and the page cut into overlapping,
// sharp pictures. Needed for newspaper PDFs: Claude's own PDF reading shrinks a broadsheet page so much that small print
// (tender tables, numbers, dates) comes back wrong or invented, while a crop of a few hundred words is read exactly.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const pdfjsDir = path.join(path.dirname(require.resolve('pdfjs-dist/package.json')), 'build');

const HTML = `<!doctype html><html><body><script type="module">
import * as pdfjs from '/pdf.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs';
let doc;
window.api = {
  async load() {
    doc = await pdfjs.getDocument({ url: '/doc.pdf', isEvalSupported: false }).promise;
    const p = await doc.getPage(1); const v = p.getViewport({ scale: 1 });
    return { pages: doc.numPages, w: v.width, h: v.height };
  },
  async text(n) {
    const p = await doc.getPage(n); const t = await p.getTextContent();
    return t.items.map((i) => i.str).join(' ');
  },
  // the whole page as one small picture (for finding where the notices are, not for reading them)
  async pageImage(n, longEdge, quality) {
    const p = await doc.getPage(n);
    const v1 = p.getViewport({ scale: 1 });
    const vp = p.getViewport({ scale: longEdge / Math.max(v1.width, v1.height) });
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await p.render({ canvasContext: g, viewport: vp }).promise;
    return c.toDataURL('image/jpeg', quality).split(',')[1];
  },
  // sharp pictures of given boxes (x0,y0,x1,y1 as 0..1000 of the page). A box up to maxPx/minScale across becomes ONE picture
  // (shrunk to at most maxPx: the AI reads about 2500 px without shrinking it itself); a bigger one is cut into overlapping pieces of that size.
  async crops(n, baseW, boxes, maxPx, minScale, margin, quality, zoom) {
    const p = await doc.getPage(n);
    const scale = baseW / p.getViewport({ scale: 1 }).width;
    const vp = p.getViewport({ scale });
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await p.render({ canvasContext: g, viewport: vp }).promise;
    const W = c.width, H = c.height, P = Math.round(maxPx / minScale);
    const starts = (a, b) => { // overlapping pieces of at most P covering a..b
      const len = b - a; if (len <= P) return [[a, b]];
      const n2 = Math.ceil((len - P * 0.15) / (P * 0.85)); const size = Math.ceil((len + (n2 - 1) * P * 0.15) / n2);
      return Array.from({ length: n2 }, (_, i) => { const s0 = Math.round(a + i * (size - P * 0.15)); return [s0, Math.min(b, s0 + size)]; });
    };
    const out = [];
    boxes.forEach((bx, bi) => {
      const x0 = Math.max(0, Math.round((bx.x0 / 1000 - margin[0]) * W)), x1 = Math.min(W, Math.round((bx.x1 / 1000 + margin[0]) * W));
      const y0 = Math.max(0, Math.round((bx.y0 / 1000 - margin[1]) * H)), y1 = Math.min(H, Math.round((bx.y1 / 1000 + margin[1]) * H));
      if (x1 - x0 < 40 || y1 - y0 < 40) return;
      for (const [ya, yb] of starts(y0, y1)) for (const [xa, xb] of starts(x0, x1)) {
        const w = xb - xa, h = yb - ya, k = Math.min(zoom, maxPx / Math.max(w, h)); // zoom > 1 enlarges a small piece: bigger glyphs are read more reliably
        const t = document.createElement('canvas'); t.width = Math.round(w * k); t.height = Math.round(h * k);
        const tg = t.getContext('2d'); tg.imageSmoothingQuality = 'high';
        tg.drawImage(c, xa, ya, w, h, 0, 0, t.width, t.height);
        out.push({ box: bi, w: t.width, h: t.height, region: { x0: xa / W * 1000, y0: ya / H * 1000, x1: xb / W * 1000, y1: yb / H * 1000 }, data: t.toDataURL('image/jpeg', quality).split(',')[1] });
      }
    });
    c.width = c.height = 0;
    return out;
  },
  async tiles(n, baseW, tilePx, overlap, quality) {
    const p = await doc.getPage(n);
    const scale = baseW / p.getViewport({ scale: 1 }).width;
    const vp = p.getViewport({ scale });
    const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await p.render({ canvasContext: g, viewport: vp }).promise;
    const W = c.width, H = c.height;
    const tw = Math.min(W, tilePx), th = Math.min(H, tilePx);
    const starts = (len, size) => { // overlapping start positions that cover 0..len, the last one flush with the end
      const out = []; const step = Math.round(size * (1 - overlap));
      for (let p = 0; p + size < len; p += step) out.push(p);
      if (!out.length || out[out.length - 1] !== len - size) out.push(len - size);
      return out;
    };
    const xs = starts(W, tw), ys = starts(H, th);
    const out = [];
    for (const y of ys) for (const x of xs) {
      const t = document.createElement('canvas'); t.width = tw; t.height = th;
      const tg = t.getContext('2d');
      tg.drawImage(c, x, y, tw, th, 0, 0, tw, th);
      // how much of the crop is ink: a blank margin or a plain photo is not worth a call
      const s = document.createElement('canvas'); s.width = s.height = 100;
      const sg = s.getContext('2d'); sg.drawImage(t, 0, 0, 100, 100);
      const px = sg.getImageData(0, 0, 100, 100).data; let dark = 0;
      for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] < 600) dark++;
      out.push({ x, y, ink: dark / 10000, data: t.toDataURL('image/jpeg', quality).split(',')[1] });
    }
    c.width = c.height = 0;
    return out;
  },
};
window.ready = true;
</script></body></html>`;

/**
 * Open a PDF for page-by-page reading. Returns { pages, widthPt, heightPt, text(n), tiles(n), close() }.
 * The browser only ever sees the in-memory files below; every other request is refused.
 */
export async function openPdf(buffer) {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    const files = {
      '/page.html': ['text/html', Buffer.from(HTML)],
      '/pdf.mjs': ['text/javascript', fs.readFileSync(path.join(pdfjsDir, 'pdf.min.mjs'))],
      '/pdf.worker.mjs': ['text/javascript', fs.readFileSync(path.join(pdfjsDir, 'pdf.worker.min.mjs'))],
      '/doc.pdf': ['application/pdf', buffer],
    };
    await context.route('**/*', (route) => {
      const u = new URL(route.request().url());
      const f = u.hostname === 'pdf.local' && files[u.pathname];
      return f ? route.fulfill({ status: 200, contentType: f[0], body: f[1] }) : route.abort();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(120000);
    await page.goto('http://pdf.local/page.html');
    await page.waitForFunction('window.ready === true');
    const info = await page.evaluate(() => window.api.load());
    return {
      pages: info.pages,
      widthPt: info.w,
      heightPt: info.h,
      text: (n) => page.evaluate((x) => window.api.text(x), n),
      // overlapping square pictures of page n, each tilePx wide (1568 px is the most the AI reads without shrinking it), cut from a
      // render baseW px wide so that small print stays sharp
      tiles: async (n, { baseW = 3600, tilePx = 1568, overlap = 0.25, quality = 0.88 } = {}) =>
        (await page.evaluate((a) => window.api.tiles(...a), [n, baseW, tilePx, overlap, quality]))
          .map((t) => ({ x: t.x, y: t.y, ink: t.ink, buf: Buffer.from(t.data, 'base64') })),
      pageImage: async (n, { longEdge = 1568, quality = 0.85 } = {}) => Buffer.from(await page.evaluate((a) => window.api.pageImage(...a), [n, longEdge, quality]), 'base64'),
      crops: async (n, boxes, { baseW = 5000, maxPx = 2500, minScale = 0.7, margin = [0.05, 0.02], quality = 0.9, zoom = 1 } = {}) =>
        (await page.evaluate((a) => window.api.crops(...a), [n, baseW, boxes, maxPx, minScale, margin, quality, zoom]))
          .map((t) => ({ box: t.box, w: t.w, h: t.h, region: t.region, buf: Buffer.from(t.data, 'base64') })),
      close: () => browser.close().catch(() => {}),
    };
  } catch (err) {
    await browser.close().catch(() => {});
    throw err;
  }
}

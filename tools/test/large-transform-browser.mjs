

import assert from 'node:assert/strict';
import { loadPlaywright, WEBGPU_ARGS } from './pw.mjs';
import { createJpegEncoder } from '../../core/jpeg-encode.js';

const W = 9000, H = 8000;
const enc = createJpegEncoder({ width: W, height: H, quality: 90 });
const row = new Uint8Array(W * 8 * 4);
for (let y = 0; y < H; y += 8) {
  for (let r = 0; r < 8; r++) {
    const yy = y + r;
    for (let x = 0; x < W; x++) {
      const o = (r * W + x) * 4;
      if (yy < H / 2 && x < W / 2) { row[o] = 255; row[o + 1] = 0; row[o + 2] = 0; }
      else if (yy < H / 2) { row[o] = 0; row[o + 1] = 255; row[o + 2] = 0; }
      else if (x < W / 2) { row[o] = 0; row[o + 1] = 0; row[o + 2] = 255; }
      else { row[o] = 255; row[o + 1] = 255; row[o + 2] = 0; }
      row[o + 3] = 255;
    }
  }
  enc.writeRows(row, 8);
}
const jpg = new Uint8Array(await enc.finish().arrayBuffer());

const PW = await loadPlaywright();
if (!PW) throw new Error('Playwright required');
const browser = await PW.chromium.launch({
  executablePath: process.env.CHROMIUM || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: WEBGPU_ARGS,
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + (e.stack || e.message).split('\n')[0]));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
  await page.goto(`http://127.0.0.1:${process.argv[2] || 8787}/editor`);
  await page.waitForFunction(() => window.__psd_editor?.paint, null, { timeout: 60000 });
  await page.setInputFiles('#file', { name: 'large-quad.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg) });
  await page.waitForFunction(() => { const l = window.__psd_editor.state.doc?.layers?.[0]; return l && l.width > 1 && (l.lazyRasterSource || l.rgba); }, null, { timeout: 180000 });
  await page.waitForFunction(() => window.__psd_editor.actions.enabled('layer.new'), null, { timeout: 120000 });
  await page.waitForTimeout(300);
  const out = await page.evaluate(async ({ W, H }) => {
    const A = window.__psd_editor, M = await import('/editor/app/28-layer-props-transform.js'), X = await import('/editor/app/48-info-export.js');
    const t = M.ensureLayerTransform(0);
    t.rot = 90; t.w = W / 2; t.h = H / 2; t.x = (W - t.w) / 2; t.y = (H - t.h) / 2;
    const blobs = [], orig = URL.createObjectURL;
    URL.createObjectURL = b => { try { if (b instanceof Blob) blobs.push(b); } catch {} return orig(b); };
    try { await X.quickExportPng(); } finally { URL.createObjectURL = orig; }
    const bm = await createImageBitmap(blobs[0], { resizeWidth: 400, resizeHeight: Math.round(400 * H / W) });
    const cv = new OffscreenCanvas(bm.width, bm.height), g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
    const P = (dx, dy) => [...g.getImageData(Math.floor(dx / W * bm.width), Math.floor(dy / H * bm.height), 1, 1).data];
    return { bytes: blobs[0].size, dims: [A.state.docW, A.state.docH],
      px: { red: P(5500, 2875), green: P(5500, 5125), yellow: P(3500, 5125), blue: P(3500, 2875), outside: P(100, 100) } };
  }, { W, H });
  console.log(JSON.stringify(out));
  const isColor = (p, r, g, b) => Math.abs(p[0] - r) < 70 && Math.abs(p[1] - g) < 70 && Math.abs(p[2] - b) < 70;
  assert.deepEqual(out.dims, [W, H]);
  assert.ok(out.bytes > 1000);
  assert.ok(isColor(out.px.red, 255, 0, 0) && isColor(out.px.green, 0, 255, 0), '旋转 PNG 红/绿象限');
  assert.ok(isColor(out.px.blue, 0, 0, 255) && isColor(out.px.yellow, 255, 255, 0), '旋转 PNG 蓝/黄象限');
  assert.equal(out.px.outside[3], 0, 'PNG 四角应透明');
  assert.deepEqual(errors, []);
  console.log('✓ 72MP JPG 旋转缩放流式 PNG 正确');
} finally {
  await browser.close();
}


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

  const out = await page.evaluate(async ({ width, height }) => {
    const A = window.__psd_editor, M = await import('/editor/app/28-layer-props-transform.js'), Q = await import('/core/quad-warp.js'),
      R = await import('/editor/app/30-render.js'), X = await import('/editor/app/48-info-export.js');
    const t = M.ensureLayerTransform(0), q = [[1500, 0], [7500, 1000], [9000, 8000], [0, 7000]];
    t.quad = q; t.x = 0; t.y = 0; t.w = width; t.h = height;
    const fwd = Q.quadMatrix(width, height, q);
    const pts = { red: Q.applyMatrix(fwd, 2250, 2000), green: Q.applyMatrix(fwd, 6750, 2000), blue: Q.applyMatrix(fwd, 2250, 6000), yellow: Q.applyMatrix(fwd, 6750, 6000) };
    const rr = await R.compositeRegionRGBA(pts.red[0] - 12, pts.red[1] - 12, pts.red[0] + 12, pts.red[1] + 12);
    const regionRed = rr ? [...rr.data.subarray((12 * rr.width + 12) * 4, (12 * rr.width + 12) * 4 + 4)] : null;
    const blobs = [], orig = URL.createObjectURL;
    URL.createObjectURL = b => { try { if (b instanceof Blob) blobs.push(b); } catch {} return orig(b); };
    try { await X.quickExportPng(); } finally { URL.createObjectURL = orig; }
    const bm = await createImageBitmap(blobs[0], { resizeWidth: 600, resizeHeight: Math.round(600 * height / width) });
    const cv = new OffscreenCanvas(bm.width, bm.height), g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
    const P = p => [...g.getImageData(Math.min(bm.width - 1, Math.floor(p[0] / width * bm.width)), Math.min(bm.height - 1, Math.floor(p[1] / height * bm.height)), 1, 1).data];
    return { regionRed, png: Object.fromEntries(Object.entries(pts).map(([k, p]) => [k, P(p)])) };
  }, { width: W, height: H });
  console.log(JSON.stringify(out));
  const isColor = (p, r, g, b) => p && Math.abs(p[0] - r) < 70 && Math.abs(p[1] - g) < 70 && Math.abs(p[2] - b) < 70;
  assert.ok(isColor(out.regionRed, 255, 0, 0), '透视变换的局部取样应命中红色象限');
  assert.ok(isColor(out.png.red, 255, 0, 0) && isColor(out.png.green, 0, 255, 0), '透视 PNG 红/绿象限应正确');
  assert.ok(isColor(out.png.blue, 0, 0, 255) && isColor(out.png.yellow, 255, 255, 0), '透视 PNG 蓝/黄象限应正确');
  assert.deepEqual(errors, []);
  console.log('✓ 72MP JPG 透视导出与局部合成取样正确');
} finally {
  await browser.close();
}


import assert from 'node:assert/strict';
import { loadPlaywright, WEBGPU_ARGS } from './pw.mjs';
import { createJpegEncoder } from '../../core/jpeg-encode.js';

const W = 9000, H = 8000;
const enc = createJpegEncoder({ width: W, height: H, quality: 90 });
const row = new Uint8Array(W * 8 * 4);
for (let y = 0; y < H; y += 8) {
  for (let r = 0; r < 8; r++) {
    for (let x = 0; x < W; x++) {
      const o = (r * W + x) * 4;
      if (x < W / 2) { row[o] = 255; row[o + 1] = 0; row[o + 2] = 0; }
      else { row[o] = 0; row[o + 1] = 0; row[o + 2] = 255; }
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
  await page.setInputFiles('#file', { name: 'vector-mask.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg) });
  await page.waitForFunction(() => { const l = window.__psd_editor.state.doc?.layers?.[0]; return l && l.width > 1; }, null, { timeout: 180000 });
  await page.waitForFunction(() => window.__psd_editor.actions.enabled('layer.new'), null, { timeout: 120000 });
  await page.waitForTimeout(300);

  const out = await page.evaluate(async () => {
    const A = window.__psd_editor, X = await import('/editor/app/48-info-export.js'), V = await import('/editor/app/50-clipboard-merge-mask.js');
    A.selectLayers([0]);
    const added = await V.addVectorMaskUI('hide');
    await new Promise(r => setTimeout(r, 800));
    const rect = [{ closed: true, operation: 1,
      knots: [[0, 0], [4500, 0], [4500, 8000], [0, 8000]].map(p => ({ anchor: p, in: p, out: p })) }];
    const pathSet = V.setVectorMaskPathsUI(rect);
    await new Promise(r => setTimeout(r, 500));
    const vm = A.state.doc.layers[0]?.vectorMask;
    const pngOf = async () => {
      const blobs = [], orig = URL.createObjectURL;
      URL.createObjectURL = b => { try { if (b instanceof Blob) blobs.push(b); } catch {} return orig(b); };
      try { await X.quickExportPng(); } finally { URL.createObjectURL = orig; }
      if (!blobs[0]) return { missing: true, err: document.querySelector('#err')?.textContent || '' };
      const tw = 400, th = Math.round(400 * 8000 / 9000);
      const bm = await createImageBitmap(blobs[0], { resizeWidth: tw, resizeHeight: th });
      const cv = new OffscreenCanvas(tw, th), g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
      const P = (dx, dy) => [...g.getImageData(Math.floor(dx / 9000 * tw), Math.floor(dy / 8000 * th), 1, 1).data];
      return { px: { left: P(2250, 4000), right: P(6750, 4000), edge: P(4500, 4000) }, bytes: blobs[0].size };
    };
    const png = await pngOf();
    return { added, pathSet, hasVector: !!vm, png, err: document.querySelector('#err')?.textContent || '',
      notice: document.querySelector('#notice')?.textContent || '' };
  });
  console.log(JSON.stringify(out));
  assert.equal(out.added, true);
  assert.equal(out.pathSet, true);
  assert.equal(out.hasVector, true);
  assert.ok(out.png.px.left[0] > 230 && out.png.px.left[1] < 40 && out.png.px.left[2] < 40, '矢量蒙版内左半应保留红色');
  assert.ok(out.png.px.right[3] < 20, '矢量蒙版外右半应透明');
  assert.equal(out.err, '');
  assert.deepEqual(errors, []);
  console.log('✓ 72MP JPG 的矢量蒙版在流式 PNG 中按区域光栅化并正确裁剪');
} finally {
  await browser.close();
}

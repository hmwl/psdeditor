

import assert from 'node:assert/strict';
import { loadPlaywright, WEBGPU_ARGS } from './pw.mjs';
import { createJpegEncoder } from '../../core/jpeg-encode.js';

const W = 32000, H = 1500;
const enc = createJpegEncoder({ width: W, height: H, quality: 85 });
const row = new Uint8Array(W * 8 * 4);
for (let y = 0; y < H; y += 8) {
  for (let r = 0; r < 8; r++) {
    for (let x = 0; x < W; x++) {
      const o = (r * W + x) * 4;
      if (x < W / 2) { row[o] = 255; row[o + 1] = 120; row[o + 2] = 0; }
      else { row[o] = 0; row[o + 1] = 30; row[o + 2] = 200; }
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
  await page.setInputFiles('#file', { name: 'pano.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg) });
  await page.waitForFunction(() => { const l = window.__psd_editor.state.doc?.layers?.[0]; return l && l.width > 1; }, null, { timeout: 180000 });
  await page.waitForFunction(() => window.__psd_editor.actions.enabled('layer.new'), null, { timeout: 120000 });
  await page.waitForTimeout(300);
  const out = await page.evaluate(async () => {
    const A = window.__psd_editor, X = await import('/editor/app/48-info-export.js');
    const opened = [A.state.docW, A.state.docH], layer = [A.state.doc.layers[0].width, A.state.doc.layers[0].height];
    await A.lazy.selection();
    A.sel.rect(0, 0, 31000, 1500, 'replace'); await new Promise(r => setTimeout(r, 100));
    const crop = await A.actions.run('image.crop'); await new Promise(r => setTimeout(r, 700));
    const cropped = [A.state.docW, A.state.docH];
    const built = await A.buildPsdBuffer({ fast: true }), buf = built.buf, dv = new DataView(buf);
    const header = { ver: dv.getUint16(4), w: dv.getUint32(18), h: dv.getUint32(14) };
    await A.loadPsd(new File([buf], 'pano-crop.psb')); await new Promise(r => setTimeout(r, 1200));
    const j = await X.writeLazyJpeg(A.state.doc.layers[0], 0, null, 80, null, null);
    const bm = await createImageBitmap(j.blob, { resizeWidth: 200, resizeHeight: 10 });
    const cv = new OffscreenCanvas(200, 10), g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
    return { opened, layer, crop, cropped, bytes: buf.byteLength || buf.length, header,
      reopen: [A.state.docW, A.state.docH], px: { left: [...g.getImageData(30, 5, 1, 1).data], right: [...g.getImageData(170, 5, 1, 1).data] },
      err: document.querySelector('#err')?.textContent || '' };
  });
  console.log(JSON.stringify(out));
  assert.deepEqual(out.opened, [32000, 1500]);
  assert.deepEqual(out.layer, [32000, 1500]);
  assert.equal(out.crop, true);
  assert.deepEqual(out.cropped, [31000, 1500]);
  assert.equal(out.header.ver, 2, '裁剪后 >30000 应写 PSB');
  assert.equal(out.header.w, 31000);
  assert.equal(out.header.h, 1500);
  assert.deepEqual(out.reopen, [31000, 1500]);
  assert.ok(Math.abs(out.px.left[0] - 255) <= 6 && Math.abs(out.px.left[1] - 120) <= 8);
  assert.ok(Math.abs(out.px.right[2] - 200) <= 8 && out.px.right[0] <= 8);
  assert.equal(out.err, '');
  assert.deepEqual(errors, []);
  console.log('✓ 32000px 长图打开不被夹断，裁剪到 31000 写成 PSB 且像素正确');
} finally {
  await browser.close();
}

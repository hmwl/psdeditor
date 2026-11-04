
import assert from 'node:assert/strict';
import { loadPlaywright, WEBGPU_ARGS } from './pw.mjs';
import { createJpegEncoder } from '../../core/jpeg-encode.js';

const W = 9000, H = 8000;
const enc = createJpegEncoder({ width: W, height: H, quality: 88 });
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
  await page.setInputFiles('#file', { name: 'large-resize.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg) });
  await page.waitForFunction(() => { const l = window.__psd_editor.state.doc?.layers?.[0]; return l && l.width > 1 && (l.lazyRasterSource || l.rgba); }, null, { timeout: 180000 });
  await page.waitForFunction(() => window.__psd_editor.actions.enabled('layer.new'), null, { timeout: 120000 });
  await page.waitForTimeout(300);

  const out = await page.evaluate(async () => {
    const A = window.__psd_editor, DS = await import('/editor/app/08-doc-size.js'), M = await import('/editor/app/28-layer-props-transform.js'), X = await import('/editor/app/48-info-export.js');
    const R = { groupErr: '', saveErr: '' };
    const resized = DS.resizeImage(4695, 4000);
    await new Promise(r => setTimeout(r, 800));
    const tf = M.getTransformValues(0);


    A.selectLayers([0]);
    await A.actions.run('layer.group'); await A.lastAction;
    await new Promise(r => setTimeout(r, 2500));
    R.groupErr = document.querySelector('#err')?.textContent || '';
    const built = await A.buildPsdBuffer({ refreshWarpCaches: true, onSnapshot: () => {}, onProgress: () => {} });
    R.saveErr = document.querySelector('#err')?.textContent || '';
    const bytes = built.buf;
    await A.loadPsd(new File([bytes], 'resized.psd'));
    await new Promise(r => setTimeout(r, 1500));
    R.reopenLayers = A.state.doc.layers.map((l, i) => [l.name, (A.state.layerTree?.flat?.[i] || {}).groupType ?? null]);
    R.reopenDims = [A.state.docW, A.state.docH];
    const L = A.state.doc.layers.find(l => l.width > 1000) || A.state.doc.layers[0];
    const j = await X.writeLazyJpeg(L, 0, null, 80, null, null);
    const bm = await createImageBitmap(j.blob, { resizeWidth: 200, resizeHeight: 170 });
    const cv = new OffscreenCanvas(200, 170), g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
    const P = (x, y) => [...g.getImageData(x, y, 1, 1).data];
    return { resized, dims: [A.state.docW, A.state.docH], tf: { w: tf.w, h: tf.h }, bytes: bytes.byteLength || bytes.length,
      groupErr: R.groupErr, saveErr: R.saveErr, reopenLayers: R.reopenLayers, reopenDims: R.reopenDims,
      px: { tl: P(50, 45), tr: P(150, 45), bl: P(50, 125), br: P(150, 125) },
      err: document.querySelector('#err')?.textContent || '' };
  });
  console.log(JSON.stringify(out));
  assert.equal(out.resized, true);
  assert.deepEqual(out.dims, [4695, 4000]);
  assert.equal(out.tf.w, 4695);
  assert.equal(out.tf.h, 4000);
  const isColor = (p, r, g, b) => Math.abs(p[0] - r) < 70 && Math.abs(p[1] - g) < 70 && Math.abs(p[2] - b) < 70;
  assert.equal(out.groupErr, '', '缩放后编组应无错误');
  assert.equal(out.saveErr, '', '缩放+编组后保存应成功');
  assert.deepEqual(out.reopenDims, [4695, 4000], '重开尺寸 = 缩放后');
  assert.deepEqual(out.reopenLayers, [['</Layer group>', 3], ['图层 0', null], ['组 1', 1]], '重开含组结构');
  assert.ok(isColor(out.px.tl, 255, 0, 0), '缩放后左上应为红色');
  assert.ok(isColor(out.px.tr, 0, 255, 0), '缩放后右上应为绿色');
  assert.ok(isColor(out.px.bl, 0, 0, 255), '缩放后左下应为蓝色');
  assert.ok(isColor(out.px.br, 255, 255, 0), '缩放后右下应为黄色');
  assert.equal(out.err, '');
  assert.deepEqual(errors, []);
  console.log('✓ 大 JPG 图像大小缩放、保存与重开正确');
} finally {
  await browser.close();
}

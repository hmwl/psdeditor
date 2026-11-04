

import assert from 'node:assert/strict';
import { loadPlaywright, WEBGPU_ARGS } from './pw.mjs';
import { largeZipFixture } from './large-zip-fixture.mjs';

const W = 9390, H = 20000;
const psd = await largeZipFixture(W, H, { compression: 'rle' });
const PW = await loadPlaywright();
if (!PW) throw new Error('Playwright required');
const browser = await PW.chromium.launch({
  executablePath: process.env.CHROMIUM || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: WEBGPU_ARGS,
});
const editor = `http://127.0.0.1:${process.argv[2] || 8787}/editor`;
const errors = [];
const watch = page => {
  page.on('pageerror', e => errors.push('pageerror: ' + (e.stack || e.message).split('\n')[0]));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
};
try {
  const build = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  watch(build);
  await build.goto(editor);
  await build.waitForFunction(() => window.__psd_editor?.paint, null, { timeout: 60000 });
  await build.setInputFiles('#file', { name: 'large-transform.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: Buffer.from(psd) });
  await build.waitForFunction(() => { const l = window.__psd_editor.state.doc?.layers?.[0]; return l && l.width > 1; }, null, { timeout: 180000 });
  await build.waitForFunction(() => window.__psd_editor.actions.enabled('layer.new'), null, { timeout: 120000 });
  await build.waitForTimeout(300);
  const built = await build.evaluate(async ({ W, H }) => {
    const A = window.__psd_editor, M = await import('/editor/app/28-layer-props-transform.js');
    const t = M.ensureLayerTransform(0);
    t.rot = 90; t.w = W / 2; t.h = H / 2; t.x = (W - t.w) / 2; t.y = (H - t.h) / 2;
    const out = await A.buildPsdBuffer({ fast: true });
    const u8 = new Uint8Array(out.buf);
    let s = '';
    for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
    return { b64: btoa(s), bytes: u8.length, notes: out.notes };
  }, { W, H });
  await build.close();

  const verify = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  watch(verify);
  await verify.goto(editor);
  await verify.waitForFunction(() => window.__psd_editor?.paint, null, { timeout: 60000 });
  await verify.setInputFiles('#file', { name: 'large-transform.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: Buffer.from(built.b64, 'base64') });
  await verify.waitForFunction(() => { const l = window.__psd_editor.state.doc?.layers?.[0]; return l && l.width > 1; }, null, { timeout: 180000 });
  await verify.waitForFunction(() => window.__psd_editor.actions.enabled('layer.new'), null, { timeout: 120000 });
  const out = await verify.evaluate(async ({ W, H }) => {
    const A = window.__psd_editor, X = await import('/editor/app/48-info-export.js'), L = A.state.doc.layers[0];
    const { readLazyLayerPixel } = await import('/core/psd-raster.js');
    const px = { center: readLazyLayerPixel(L, 4695, 10000, A.state.doc.mode),
      outside: readLazyLayerPixel(L, 100, 100, A.state.doc.mode) };
    const j = await X.writeLazyJpeg(L, 0, null, 70, null, null);
    const head = new Uint8Array(await j.blob.slice(0, 4096).arrayBuffer());
    let jw = 0, jh = 0;
    for (let i = 0; i + 8 < head.length; i++) if (head[i] === 0xff && (head[i + 1] === 0xc0 || head[i + 1] === 0xc2)) { jh = (head[i + 5] << 8) | head[i + 6]; jw = (head[i + 7] << 8) | head[i + 8]; break; }
    return { dims: [A.state.docW, A.state.docH], stale: !!L.lazyRasterFile, px, jpeg: { bytes: j.blob.size, w: jw, h: jh } };
  }, { W, H });
  await verify.close();
  console.log(JSON.stringify({ bytes: built.bytes, notes: built.notes, ...out }));
  assert.deepEqual(out.dims, [W, H]);
  assert.equal(out.stale, false);
  assert.ok(built.bytes > psd.byteLength * 0.5, '变换后应重新编码图层像素');
  assert.equal(out.px.outside[3], 0, '旋转缩放后四角应透明');
  assert.ok(out.px.center && Math.abs(out.px.center[0] - 171) <= 4 && Math.abs(out.px.center[1] - 65) <= 4 && Math.abs(out.px.center[2] - 211) <= 4, '中心应保留图内容');
  assert.equal(out.jpeg.w, W);
  assert.equal(out.jpeg.h, H);
  assert.ok(out.jpeg.bytes > 1000);
  assert.deepEqual(errors, []);
  console.log('✓ 187MP PSD 变换烘焙与重开像素正确');
} finally {
  await browser.close();
}


import assert from 'node:assert/strict';
import { loadPlaywright, WEBGPU_ARGS } from './pw.mjs';
import { largeZipFixture } from './large-zip-fixture.mjs';

const W = 9000, H = 8000;
const psd = await largeZipFixture(W, H, { compression: 'rle', mask: true });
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
  await page.setInputFiles('#file', { name: 'large-mask.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: Buffer.from(psd) });
  await page.waitForFunction(() => { const l = window.__psd_editor.state.doc?.layers?.[0]; return l && l.width > 1; }, null, { timeout: 180000 });
  await page.waitForFunction(() => window.__psd_editor.actions.enabled('layer.new'), null, { timeout: 120000 });
  await page.waitForTimeout(500);

  const out = await page.evaluate(async ({ W, H }) => {
    const A = window.__psd_editor, M = await import('/editor/app/28-layer-props-transform.js');
    const { readLazyLayerPixel, readLazyMaskValue } = await import('/core/psd-raster.js');
    const before = A.state.doc.layers[0].mask;
    const t = M.ensureLayerTransform(0);
    t.rot = 90; t.w = W / 2; t.h = H / 2; t.x = (W - t.w) / 2; t.y = (H - t.h) / 2;
    const built = await A.buildPsdBuffer({ fast: true });
    const bytes = built.buf;
    await A.loadPsd(new File([bytes], 'large-mask-transform.psd'));
    await new Promise(r => setTimeout(r, 1500));
    const L = A.state.doc.layers[0], m = L.mask, b = L.bounds;
    const at = (dx, dy) => {
      const lx = dx - b.left, ly = dy - b.top;
      const px = readLazyLayerPixel(L, lx, ly, A.state.doc.mode);
      const mv = m ? readLazyMaskValue(L, dx - m.left, dy - m.top, false) : null;
      return { px: px && px.map(v => Math.round(v)), mv };
    };
    return {
      before: before && { w: before.width, h: before.height, ch: before.lazyChannel },
      bytes: bytes.byteLength || bytes.length,
      bounds: b,
      mask: m && { w: m.width, h: m.height, left: m.left, top: m.top, lazy: m.lazyChannel },
      top: at(4500, 2875), bottom: at(4500, 5125),
      err: document.querySelector('#err')?.textContent || '',
      notes: built.notes || null,
    };
  }, { W, H });
  console.log(JSON.stringify(out));
  assert.ok(out.bytes > 0);
  assert.ok(out.mask && out.mask.w > 0 && out.mask.h > 0, '变换后仍应保留蒙版');

  assert.deepEqual(out.bounds, { top: 0, left: 0, bottom: 8000, right: 9000 });
  assert.ok(Math.abs(out.mask.left - 2500) <= 2 && Math.abs(out.mask.top - 1750) <= 2, '蒙版矩形应落在变换后的图层范围');
  assert.ok(Math.abs(out.mask.w - 4000) <= 3 && Math.abs(out.mask.h - 4500) <= 3);
  assert.equal(out.top.mv, 255, '源蒙版左半（255）旋转后应落在目标上半');
  assert.equal(out.bottom.mv, 0, '源蒙版右半（0）旋转后应落在目标下半');
  assert.ok(Math.abs(out.top.px[0] - 171) <= 4 && Math.abs(out.top.px[1] - 65) <= 4 && Math.abs(out.top.px[2] - 211) <= 4);
  assert.equal(out.top.px[3], 255, '可见半边的 alpha 应保留');
  assert.equal(out.bottom.px[3], 0, '隐藏半边的 alpha 应为 0');
  assert.equal(out.err, '');
  assert.deepEqual(errors, []);
  console.log('✓ 72MP 带蒙版图层旋转缩放保存：蒙版通道随图层重采样');
} finally {
  await browser.close();
}

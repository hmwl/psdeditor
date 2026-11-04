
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
  await page.setInputFiles('#file', { name: 'group-base.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg) });
  await page.waitForFunction(() => { const l = window.__psd_editor.state.doc?.layers?.[0]; return l && l.width > 1; }, null, { timeout: 180000 });
  await page.waitForFunction(() => window.__psd_editor.actions.enabled('layer.new'), null, { timeout: 120000 });
  await page.waitForTimeout(300);

  const out = await page.evaluate(async () => {
    const A = window.__psd_editor, X = await import('/editor/app/48-info-export.js'), OP = await import('/editor/app/27-gradient-editor.js');
    A.selectLayers([0]);
    const grouped = await A.actions.run('layer.group');
    let head = -1;
    for (let k = 0; k < 30; k++) {
      await new Promise(r => setTimeout(r, 200));
      const heads = A.state.doc.layers.map((l, i) => l.group && (l.group.type === 1 || l.group.type === 2) ? i : -1).filter(i => i >= 0);
      if (heads.length) { head = heads[heads.length - 1]; break; }
    }
    A.selectLayers([head]);
    await A.lazy.selection();
    A.sel.rect(0, 0, 4500, 8000, 'replace');
    const B = await import('/editor/app/38-brush-engine.js');
    const masked = B.maskFromSelection(head);
    await new Promise(r => setTimeout(r, 500));
    OP.setLayerOpacity(head, 128);
    await new Promise(r => setTimeout(r, 400));
    const pngOf = async () => {
      const blobs = [], orig = URL.createObjectURL;
      URL.createObjectURL = b => { try { if (b instanceof Blob) blobs.push(b); } catch {} return orig(b); };
      try { await X.quickExportPng(); } finally { URL.createObjectURL = orig; }
      if (!blobs[0]) return { missing: true, err: document.querySelector('#err')?.textContent || '' };
      const tw = 400, th = Math.round(400 * 8000 / 9000);
      const bm = await createImageBitmap(blobs[0], { resizeWidth: tw, resizeHeight: th });
      const cv = new OffscreenCanvas(tw, th), g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
      const P = (dx, dy) => [...g.getImageData(Math.floor(dx / 9000 * tw), Math.floor(dy / 8000 * th), 1, 1).data];
      return { px: { left: P(2250, 4000), right: P(6750, 4000) }, bytes: blobs[0].size };
    };
    const png50 = await pngOf();
    OP.setLayerOpacity(head, 255);
    await new Promise(r => setTimeout(r, 400));
    const png100 = await pngOf();
    return { grouped, head, masked, png50, png100,
      layers: A.state.doc.layers.map(l => [l.name, l.group?.type ?? null, l.opacity, !!l.mask]),
      err: document.querySelector('#err')?.textContent || '' };
  });
  console.log(JSON.stringify(out));
  assert.equal(out.grouped, true);
  assert.equal(out.masked, true);
  assert.ok(out.head >= 0 && out.layers[out.head][1] === 1, '应找到包含底图的组头');
  const l50 = out.png50.px, l100 = out.png100.px;
  assert.ok(l50.left[0] > 230 && l50.left[1] < 40 && l50.left[2] < 40, '左半颜色应来自底图');
  assert.ok(l50.left[3] > 100 && l50.left[3] < 160, '组不透明度 50%：左半 alpha 约 128');
  assert.ok(l50.right[3] < 20, '组蒙版右半隐藏');
  assert.ok(l100.left[3] > 230, '恢复 100% 后左半 alpha 应回到 255');
  assert.ok(l100.right[3] < 20);
  assert.equal(out.err, '');
  assert.deepEqual(errors, []);
  console.log('✓ 72MP 底图位于隔离组时的组不透明度与组蒙版合成正确');
} finally {
  await browser.close();
}

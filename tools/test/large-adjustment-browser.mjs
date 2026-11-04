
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
  await page.setInputFiles('#file', { name: 'adjust.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg) });
  await page.waitForFunction(() => { const l = window.__psd_editor.state.doc?.layers?.[0]; return l && l.width > 1; }, null, { timeout: 180000 });
  await page.waitForFunction(() => window.__psd_editor.actions.enabled('layer.new'), null, { timeout: 120000 });
  await page.waitForTimeout(300);

  const out = await page.evaluate(async () => {
    const A = window.__psd_editor, X = await import('/editor/app/48-info-export.js');
    const en = A.actions.enabled('layer.adjust.invert');
    const added = await A.actions.run('layer.adjust.invert');
    await new Promise(r => setTimeout(r, 900));
    const adj = A.state.doc.layers.find(l => l.adjustment);
    const blobs = [], orig = URL.createObjectURL;
    URL.createObjectURL = b => { try { if (b instanceof Blob) blobs.push(b); } catch {} return orig(b); };
    let exported = false, err = '';
    try { exported = await X.quickExportPng(); } catch (e) { err = String(e.message || e); } finally { URL.createObjectURL = orig; }
    const exportFmt = async (format) => {
      const list = [], orig2 = URL.createObjectURL;
      URL.createObjectURL = b => { try { if (b instanceof Blob) list.push(b); } catch {} return orig2(b); };
      try { await X.runExport('adj-test', { format }); } finally { URL.createObjectURL = orig2; }
      return list.sort((a, b) => b.size - a.size)[0] || null;
    };
    const sampleBlob = async (blob) => {
      if (!blob) return null;
      const tw = 400, th = Math.round(400 * 8000 / 9000);
      const bm = await createImageBitmap(blob, { resizeWidth: tw, resizeHeight: th });
      const cv = new OffscreenCanvas(tw, th), g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
      const P = (dx, dy) => [...g.getImageData(Math.floor(dx / 9000 * tw), Math.floor(dy / 8000 * th), 1, 1).data];
      return { left: P(2250, 4000), right: P(6750, 4000), type: blob.type, bytes: blob.size };
    };
    const gif = await sampleBlob(await exportFmt('gif'));
    const png8 = await sampleBlob(await exportFmt('png8'));
    let px = null;
    if (blobs[0]) {
      const tw = 400, th = Math.round(400 * 8000 / 9000);
      const bm = await createImageBitmap(blobs[0], { resizeWidth: tw, resizeHeight: th });
      const cv = new OffscreenCanvas(tw, th), g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
      const P = (dx, dy) => [...g.getImageData(Math.floor(dx / 9000 * tw), Math.floor(dy / 8000 * th), 1, 1).data];
      px = { left: P(2250, 4000), right: P(6750, 4000) };
    }
    return { en, added, layers: A.state.doc.layers.map(l => [l.name, l.adjustment?.kind || null]), adj: !!adj,
      exported, bytes: blobs[0]?.size || 0, px, gif, png8, err: err || document.querySelector('#err')?.textContent || '',
      info: document.querySelector('#info')?.textContent || '' };
  });
  console.log(JSON.stringify(out));
  assert.equal(out.en, true);
  assert.equal(out.added, true);
  assert.equal(out.adj, true);
  assert.ok(out.bytes > 0 && out.px, '应生成 PNG');
  assert.ok(out.px.left[0] < 40 && out.px.left[1] > 210 && out.px.left[2] > 210, '红色反转后应为青色');
  assert.ok(out.px.right[0] > 210 && out.px.right[1] > 210 && out.px.right[2] < 40, '蓝色反转后应为黄色');
  assert.ok(out.gif && out.gif.left[1] > 180 && out.gif.left[2] > 180 && out.gif.left[0] < 90, 'GIF 左半应为青色');
  assert.ok(out.gif && out.gif.right[0] > 180 && out.gif.right[1] > 180 && out.gif.right[2] < 90, 'GIF 右半应为黄色');
  assert.ok(out.png8 && out.png8.left[1] > 180 && out.png8.left[2] > 180 && out.png8.left[0] < 90, 'PNG-8 左半应为青色');
  assert.ok(out.png8 && out.png8.right[0] > 180 && out.png8.right[1] > 180 && out.png8.right[2] < 90, 'PNG-8 右半应为黄色');
  assert.equal(out.err, '');
  assert.deepEqual(errors, []);
  console.log('✓ 72MP 文档的调整层在合并 PNG 导出中通过区域合成正确生效');
} finally {
  await browser.close();
}

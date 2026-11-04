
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
  await page.setInputFiles('#file', { name: 'group-effects.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg) });
  await page.waitForFunction(() => { const l = window.__psd_editor.state.doc?.layers?.[0]; return l && l.width > 1; }, null, { timeout: 180000 });
  await page.waitForFunction(() => window.__psd_editor.actions.enabled('layer.new'), null, { timeout: 120000 });
  await page.waitForTimeout(300);

  const out = await page.evaluate(async () => {
    const A = window.__psd_editor, X = await import('/editor/app/48-info-export.js');
    const OP = await import('/editor/app/27-gradient-editor.js');
    const pngOf = async () => {
      const blobs = [], orig = URL.createObjectURL;
      URL.createObjectURL = b => { try { if (b instanceof Blob) blobs.push(b); } catch {} return orig(b); };
      try { await X.quickExportPng(); } finally { URL.createObjectURL = orig; }
      const blob = blobs[0];
      if (!blob) return { missing: true, err: document.querySelector('#err')?.textContent || '' };
      const tw = 400, th = Math.round(400 * 8000 / 9000);
      const bm = await createImageBitmap(blob, { resizeWidth: tw, resizeHeight: th });
      const cv = new OffscreenCanvas(tw, th), g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
      const P = (dx, dy) => [...g.getImageData(Math.floor(dx / 9000 * tw), Math.floor(dy / 8000 * th), 1, 1).data];
      return { px: { fill: P(1250, 1250), fillOff: P(1750, 1250), base: P(1250, 3000), right: P(6750, 4000) }, bytes: blob.size };
    };

    A.selectLayers([0]);
    const added = await A.actions.run('layer.new');
    await new Promise(r => setTimeout(r, 1200));
    const whiteIdx = A.state.doc.layers.findIndex(l => l.name === '图层 1' && !l.group);
    A.selectLayers([whiteIdx]);
    await A.lazy.selection();
    A.sel.rect(1000, 1000, 1000, 1000, 'replace');
    const filled = await A.fillSelectionPixels([255, 255, 255]);
    await new Promise(r => setTimeout(r, 400));
    A.selectLayers([whiteIdx]);
    const LC = await import('/editor/app/26-layer-create.js');
    const grouped = await LC.groupSelectedUI();
    let heads = [], head = -1;
    for (let k = 0; k < 40; k++) {
      await new Promise(r => setTimeout(r, 200));
      heads = A.state.doc.layers.map((l, i) => l.group && (l.group.type === 1 || l.group.type === 2) ? i : -1).filter(i => i >= 0);
      if (heads.length) { head = heads[heads.length - 1]; break; }
    }

    OP.setLayerOpacity(head, 128);
    await new Promise(r => setTimeout(r, 400));
    const pngOpacity = await pngOf();
    OP.setLayerOpacity(head, 255);
    OP.setLayerBlend(head, 'diff');
    await new Promise(r => setTimeout(r, 400));
    const pngBlend = await pngOf();

    A.selectLayers([head]);
    await A.lazy.selection();
    A.sel.rect(1000, 1000, 500, 1000, 'replace');
    const B = await import('/editor/app/38-brush-engine.js');
    const masked = B.maskFromSelection(head);
    await new Promise(r => setTimeout(r, 500));
    const pngMask = await pngOf();


    OP.setLayerOpacity(head, 128);
    await new Promise(r => setTimeout(r, 300));
    const built = await A.buildPsdBuffer({ fast: true });
    const { parsePsdFull } = await import('/core/psd-parse.js');
    const parsed = parsePsdFull(built.buf instanceof Blob ? await built.buf.arrayBuffer() : built.buf);
    const gLatest = parsed.layers.filter(l => l.groupType === 1 || l.groupType === 2).pop();
    let exportErr = '';
    try { await A.buildPsdBuffer({}); } catch (e) { exportErr = String(e.message || e); }
    const reopen = { bytes: built.buf?.byteLength || 0, blend: gLatest?.groupBlendKey, opacity: gLatest?.opacity,
      mask: !!gLatest?.mask, exportErr };
    return { added, filled, grouped, head, heads, masked, whiteIdx, reopen,
      errAfterGroup: document.querySelector('#err')?.textContent || '', noticeAfterGroup: document.querySelector('#notice')?.textContent || '',
      pngOpacity, pngBlend, pngMask,
      layers: A.state.doc.layers.map(l => [l.name, l.group?.type ?? null, l.opacity, l.blendMode, !!l.mask]),
      tree: (A.state.layerTree?.flat || []).map(n => [n.name, n.groupType]),
      notice: document.querySelector('#notice')?.textContent || '',
      err: document.querySelector('#err')?.textContent || '' };
  });
  console.log(JSON.stringify(out));
  assert.equal(out.added, true);
  assert.equal(out.filled, true);
  assert.ok(out.head >= 0 && out.layers[out.head][1] != null, '应选中新建的组头');
  const op = out.pngOpacity.px;
  assert.ok(op.fill[0] > 230 && op.fill[1] > 95 && op.fill[1] < 165 && op.fill[2] > 95 && op.fill[2] < 165 && op.fill[3] > 230,
    '组不透明度 50%：白块与红底混合成粉红');
  assert.ok(op.base[0] > 230 && op.base[1] < 40 && op.base[2] < 40, '组外底图保持红色');
  const bl = out.pngBlend.px;
  assert.ok(bl.fill[0] < 60 && bl.fill[1] > 210 && bl.fill[2] > 210, '组差集混合：白块盖红底应得到青色');
  const mk = out.pngMask.px;
  assert.equal(out.masked, true);
  assert.ok(mk.fill[0] < 80 && mk.fill[1] > 190 && mk.fill[2] > 190, '组蒙版内保留差集结果');
  assert.ok(mk.fillOff[0] > 230 && mk.fillOff[1] < 50 && mk.fillOff[2] < 50, '组蒙版外白块隐藏，露出红底');
  assert.ok(out.reopen.bytes > 0, '结构快照应生成 PSB');
  assert.equal(out.reopen.opacity, 128);
  assert.equal(out.reopen.blend, 'diff');
  assert.equal(out.reopen.mask, true, '组蒙版应写进结构快照');


  assert.equal(out.reopen.exportErr, '', '非直通组的分层 PSD 导出应成功（底层物化 + 记录移植）');
  assert.equal(out.err, '');
  assert.deepEqual(errors, []);
  console.log('✓ 72MP 隔离组的不透明度/混合模式/组蒙版在流式 PNG 与分层 PSD 中正确合成');
} finally {
  await browser.close();
}

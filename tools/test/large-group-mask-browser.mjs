
import assert from 'node:assert/strict';
import { loadPlaywright } from './pw.mjs';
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


  args: [],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + (e.stack || e.message).split('\n')[0]));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
  await page.goto(`http://127.0.0.1:${process.argv[2] || 8787}/editor`);
  await page.waitForFunction(() => window.__psd_editor?.paint, null, { timeout: 60000 });
  await page.setInputFiles('#file', { name: 'group-mask.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg) });
  await page.waitForFunction(() => { const l = window.__psd_editor.state.doc?.layers?.[0]; return l && l.width > 1; }, null, { timeout: 180000 });
  await page.waitForFunction(() => window.__psd_editor.actions.enabled('layer.new'), null, { timeout: 120000 });
  await page.waitForTimeout(300);

  const out = await page.evaluate(async () => {
    const A = window.__psd_editor, X = await import('/editor/app/48-info-export.js');
    A.selectLayers([0]);
    const grouped = await A.actions.run('layer.group');
    await new Promise(r => setTimeout(r, 800));
    const gi = A.state.doc.layers.findIndex(l => l.group?.type === 1 || l.group?.type === 2);
    A.selectLayers([gi]);
    await A.lazy.selection();
    A.sel.rect(0, 0, 4500, 8000, 'replace');
    await new Promise(r => setTimeout(r, 150));
    let masked = await A.actions.run('layer.mask.fromSelection');
    if (!masked) {
      const B = await import('/editor/app/38-brush-engine.js');
      masked = B.maskFromSelection(gi);
    }
    let head = null;
    for (let k = 0; k < 30; k++) {
      await new Promise(r => setTimeout(r, 200));
      head = A.state.doc.layers.find(l => l.group?.type === 1 || l.group?.type === 2);
      if (head?.mask) break;
    }
    const PV = (await import('/editor/app/30-render.js')).previewCompositeDoc(A.state.doc);
    const pvHead = PV.layers.find(l => l.group?.type === 1 || l.group?.type === 2);
    const dbg = { masked, names: A.state.doc.layers.map(l => [l.name, l.group?.type ?? null, !!l.mask]), headMask: !!head?.mask, previewMask: !!pvHead?.mask };
    const pngOf = async () => {
      const blobs = [], orig = URL.createObjectURL;
      URL.createObjectURL = b => { try { if (b instanceof Blob) blobs.push(b); } catch {} return orig(b); };
      try { await X.quickExportPng(); } finally { URL.createObjectURL = orig; }
      const blob = blobs[0];
      if (!blob) return { missing: true, err: document.querySelector('#err')?.textContent || '', info: document.querySelector('#info')?.textContent || '' };
      const tw = 400, th = Math.round(400 * 8000 / 9000);
      const bm = await createImageBitmap(blob, { resizeWidth: tw, resizeHeight: th });
      const cv = new OffscreenCanvas(tw, th), g = cv.getContext('2d'); g.drawImage(bm, 0, 0);
      const P = (dx, dy) => [...g.getImageData(Math.floor(dx / 9000 * tw), Math.floor(dy / 8000 * th), 1, 1).data];
      return { px: { left: P(2250, 4000), right: P(6750, 4000), fill: P(1250, 1250), outside: P(1250, 3000), fillOff: P(1750, 1250) }, bytes: blob.size };
    };
    const png = await pngOf();

    const topHead0 = A.state.doc.layers.findIndex(l => l.group?.type === 1 || l.group?.type === 2);
    A.selectLayers([topHead0]);
    const added = await A.actions.run('layer.new');
    await new Promise(r => setTimeout(r, 2500));
    const PV2 = (await import('/editor/app/30-render.js')).previewCompositeDoc(A.state.doc);
    const headNow = PV2.layers.find(l => l.group?.type === 1 || l.group?.type === 2);
    const persisted = !!headNow?.mask;
    const png2 = await pngOf();
    const afterAdd = { added, persisted, png: png2, err: document.querySelector('#err')?.textContent || '',
      layers: A.state.doc.layers.map(l => [l.name, l.group?.type ?? null, !!l.mask]) };
    const built = await A.buildPsdBuffer({ fast: true });
    await A.loadPsd(new File([built.buf], 'group-mask.psd'));
    await new Promise(r => setTimeout(r, 1200));
    const L = A.state.doc.layers.find(l => l.group?.type === 1 || l.group?.type === 2) || A.state.doc.layers[0];
    return {
      grouped, masked, dbg, groupMask: pvHead?.mask && { w: pvHead.mask.width, h: pvHead.mask.height, def: pvHead.mask.defaultColor, left: pvHead.mask.left, top: pvHead.mask.top },
      png, afterAdd, psdBytes: built.buf?.byteLength || built.buf?.length || 0,
      reopen: { layers: A.state.doc.layers.map(l => l.name), groups: A.state.doc.layers.filter(l => l.group).length, firstMasked: !!L?.mask },
      err: document.querySelector('#err')?.textContent || '',
    };
  });
  console.log(JSON.stringify(out));
  assert.equal(out.grouped, true);
  assert.equal(out.masked, true);
  assert.ok(out.groupMask && out.groupMask.w > 0, '组头应有蒙版');
  assert.ok(out.png.px.left[0] > 180 && out.png.px.left[1] < 90 && out.png.px.left[3] > 200, '组蒙版内的左半应保留红色像素');
  assert.ok(out.png.px.right[3] < 20, '组蒙版外的右半应被隐藏（透明）');
  assert.equal(out.afterAdd.added, true);
  assert.equal(out.afterAdd.persisted, true, '新建图层后组蒙版仍应在预览层上');
  assert.ok(out.afterAdd.png.px.right[3] < 20, '新建图层后组蒙版仍应遮住右半');
  assert.equal(out.afterAdd.err, '');
  assert.ok(out.psdBytes > 0);
  assert.equal(out.err, '');
  assert.deepEqual(errors, []);
  console.log('✓ 72MP 带蒙版直通组的 PNG / 分层 PSB 导出正确应用组蒙版');
} finally {
  await browser.close();
}

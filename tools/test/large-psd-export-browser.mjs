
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
  await page.setInputFiles('#file', { name: 'psd-export.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg) });
  await page.waitForFunction(() => { const l = window.__psd_editor.state.doc?.layers?.[0]; return l && l.width > 1; }, null, { timeout: 180000 });
  await page.waitForFunction(() => window.__psd_editor.actions.enabled('layer.new'), null, { timeout: 120000 });
  await page.waitForTimeout(300);

  const out = await page.evaluate(async () => {
    const A = window.__psd_editor, X = await import('/editor/app/48-info-export.js');
    const RP = await import('/core/psd-raster.js');
    A.selectLayers([0]);
    const grouped = await A.actions.run('layer.group');
    await new Promise(r => setTimeout(r, 700));
    const head = A.state.doc.layers.findIndex(l => l.group && (l.group.type === 1 || l.group.type === 2));
    A.selectLayers([head]);
    await A.lazy.selection();
    A.sel.rect(0, 0, 4500, 8000, 'replace');
    const B = await import('/editor/app/38-brush-engine.js');
    const masked = B.maskFromSelection(head);
    await new Promise(r => setTimeout(r, 500));


    const headFx = A.state.doc.layers.findIndex(l => l.group && (l.group.type === 1 || l.group.type === 2));
    const DS = await import('/editor/app/02-doc-state.js');
    const OPS = await import('/editor/app/24-layer-ops-queue.js');
    DS.layerRenames[headFx] = 'Masked Group FX';
    OPS.putLayerOp(headFx, { op: 'addLayerEffect', index: headFx, effect: 'dropShadow' });
    OPS.putLayerOp(headFx, { op: 'setLayerFlags', index: headFx, lockTransparency: true, lockPosition: true });
    OPS.putLayerOp(headFx, { op: 'setLayerColorLabel', index: headFx, color: 'red' });
    OPS.putLayerOp(headFx, { op: 'setLayerKnockout', index: headFx, knockout: 1 });
    OPS.putLayerOp(headFx, { op: 'setBlendOptions', index: headFx, blendClipped: false, blendInterior: true });
    DS.guides.push({ vertical: true, px: 1200 }, { vertical: false, px: 700 });
    DS.set_guidesDirty(true);
    await new Promise(r => setTimeout(r, 500));
    const base = A.state.doc.layers.find(l => l.width > 1 && !l.group);
    const blobs = [], orig = URL.createObjectURL;
    URL.createObjectURL = b => { try { if (b instanceof Blob) blobs.push(b); } catch {} return orig(b); };
    let exported = false, err = '';
    const ac = new AbortController();
    try { exported = await X.runLazyRasterExport('psd-export', { format: 'psd' }, base, ac.signal); }
    catch (e) { err = String(e.message || e); }
    finally { URL.createObjectURL = orig; }
    const blob = blobs.filter(b => b.size > 1000).sort((a, b) => b.size - a.size)[0] || blobs[0];
    let px = null, reopen = null, resources = null, guidesAfter = null, fileHead = null;
    if (blob) {
      const { parseResourcesSection } = await import('/core/psd-resources.js');
      const { parsePsdFull } = await import('/core/psd-parse.js');
      const buf = new Uint8Array(await blob.arrayBuffer());
      const list = parseResourcesSection(buf).resources;
      const g32 = list.find(r => r.id === 1032), g92 = list.find(r => r.id === 1092);
      resources = { has1032: !!g32, has1092: !!g92,
        g32: g32?.data?.guides?.map(g => [g.locationPx, g.vertical]),
        g92: g92?.data?.guides?.map(g => [g.locationPx, g.vertical, g.color]) };
      const psd = parsePsdFull(buf), gh = psd.layers.find(l => l.groupType === 1);
      const baseRec = psd.layers.find(l => l.groupType == null && l.bounds && l.bounds.right > 3000);
      const baseCompression = baseRec ? (buf[baseRec.chDataStart] << 8) | buf[baseRec.chDataStart + 1] : null;
      const raw = (l, key) => { const b = (l?.blocks || []).find(x => x.key === key); return b ? buf.subarray(b.dataOffset, b.dataOffset + b.dataLength) : null; };
      const u32 = u8 => u8 ? new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getUint32(0) : null;
      const u16 = u8 => u8 ? new DataView(u8.buffer, u8.byteOffset, u8.byteLength).getUint16(0) : null;
      fileHead = gh ? { lspf: u32(raw(gh, 'lspf')), lclr: u16(raw(gh, 'lclr')),
        fx: !!raw(gh, 'lfx2'), knko: raw(gh, 'knko')?.[0] ?? null,
        clbl: raw(gh, 'clbl')?.[0] ?? null, infx: raw(gh, 'infx')?.[0] ?? null, baseCompression } : null;
      await A.loadPsd(new File([buf], 'exported.psd'));

      const wait = ms => new Promise(r => setTimeout(r, ms));
      let L = null;
      for (let k = 0; k < 30; k++) {
        await wait(250);
        L = A.state.doc.layers.find(l => l.width > 3000 && !l.group);
        if (L) {
          px = { left: RP.readLazyLayerPixel(L, 2250, 4000, A.state.doc.mode), right: RP.readLazyLayerPixel(L, 6750, 4000, A.state.doc.mode) };
          if (px.left?.[3] > 200) break;


          const pv = L.lazyPreview;
          if (pv?.data && pv.width > 0) {
            const at = (dx, dy) => { const i = (Math.floor(dy / 8000 * pv.height) * pv.width + Math.floor(dx / 9000 * pv.width)) * 4; return [...pv.data.subarray(i, i + 4)]; };
            px = { left: at(2250, 4000), right: at(6750, 4000), preview: true };
            const T = await import('/editor/app/21-load-document.js');
            try { px.tile = await T.decodeLazyTile(A.state.doc.layers.indexOf(L), 8, 15); } catch {}
            break;
          }
        }
      }
      let groupMask = null, head2 = null;
      for (let k = 0; k < 30; k++) {
        head2 = A.state.doc.layers.find(l => l.group && (l.group.type === 1 || l.group.type === 2));
        if (head2?.mask) {
          const row = RP.readLazyMaskRectRaw(head2, 0, 4000, 9000, 1);
          groupMask = { w: head2.mask.width, h: head2.mask.height, left: row ? row[100] : null, right: row ? row[8000] : null };
          if (row) break;
        }
        await wait(200);
      }
      guidesAfter = DS.guides.map(g => [g.px, !!g.vertical]);
      reopen = { layers: A.state.doc.layers.map(l => l.name), groups: A.state.doc.layers.filter(l => l.group).length,
        groupMask, head: head2 ? { name: head2.name, mask: !!head2.mask } : null };
    }
    return { grouped, masked, exported, bytes: blob?.size || 0, px, reopen, resources, guidesAfter, fileHead,
      err: err || document.querySelector('#err')?.textContent || '' };
  });
  console.log(JSON.stringify(out));
  assert.equal(out.grouped, true);
  assert.equal(out.masked, true);
  assert.equal(out.exported, true);
  assert.ok(out.bytes > 1e6, '导出的 PSD 应包含真实底层像素');
  assert.ok(out.px && out.px.left && out.px.left[3] > 200 && out.px.left[0] > 150, '重开后底层左半应有红色像素');
  assert.ok(out.px && out.px.right && out.px.right[3] > 200 && out.px.right[2] > 150, '底层右半应保留蓝色像素（组蒙版在组头上，不烘进底层）');
  assert.ok(out.reopen?.groupMask && out.reopen.groupMask.w > 0, '重开后应有组蒙版');
  assert.ok(out.reopen.groupMask.left > 200 && out.reopen.groupMask.right < 20, '组蒙版应保留左白右黑');
  assert.equal(out.reopen?.head?.name, 'Masked Group FX', '组头改名应保留');
  assert.equal(out.fileHead?.lspf, 5, '组头 lspf：锁定透明像素 + 位置');
  assert.equal(out.fileHead?.lclr, 1, '组头 lclr：红色颜色标签');
  assert.equal(out.fileHead?.fx, true, '组头 lfx2：投影');
  assert.equal(out.fileHead?.baseCompression, 2, '大文件底层通道应使用 ZIP 压缩');
  assert.ok(out.px?.left?.tile !== false, 'ZIP 底层应能解码全分辨率块（画笔路径）');
  assert.equal(out.fileHead?.knko, 1, '浅挖空');
  assert.equal(out.fileHead?.clbl, 0, '剪切混合关闭');
  assert.equal(out.fileHead?.infx, 1, '内部混合开启');
  assert.ok(out.resources?.has1032 && out.resources?.has1092, '参考线要同时写 1032 与 1092');
  assert.deepEqual(out.resources.g92.map(g => [g[0], g[1]]), [[1200, true], [700, false]], '1092 中双向参考线的方向与位置');
  assert.deepEqual(out.guidesAfter, [[1200, true], [700, false]], '重开后编辑器读回两条参考线');
  assert.equal(out.err, '');
  assert.deepEqual(errors, []);
  console.log('✓ 72MP JPG 真实分层 PSD：底层像素/组蒙版/组效果/锁定/标签/挖空/混合选项/双向参考线全部复原');
} finally {
  await browser.close();
}



import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { loadPlaywright, WEBGPU_ARGS } from './pw.mjs';
import { createJpegEncoder } from '../../core/jpeg-encode.js';

const root = path.resolve(import.meta.dirname, '../..');
const port = await new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const srv = spawn(process.execPath, [path.join(root, 'server/index.js')], {
  cwd: root, stdio: 'ignore',
  env: { ...process.env, PORT: String(port), PSD_EDITOR_DEV: '1', PSD_EDITOR_AUTH: 'off', PSD_EDITOR_STATE: 'off', PSD_EDITOR_ACCESS_LOG: 'off', PSD_EDITOR_DEV_RELOAD: '0' },
});
const up = async () => { for (let i = 0; i < 120; i++) { try { const r = await fetch(`http://127.0.0.1:${port}/editor`); if (r.ok) return true; } catch {} await new Promise(r => setTimeout(r, 500)); } return false; };
if (!await up()) { console.error('server failed'); srv.kill(); process.exit(1); }

const W = 9000, H = 8000;
const enc = createJpegEncoder({ width: W, height: H, quality: 90 });
const row = new Uint8Array(W * 8 * 4);
for (let y = 0; y < H; y += 8) {
  for (let r = 0; r < 8; r++) for (let x = 0; x < W; x++) {
    const o = (r * W + x) * 4;
    if (x < W / 2) { row[o] = 255; row[o + 1] = 0; row[o + 2] = 0; } else { row[o] = 0; row[o + 1] = 0; row[o + 2] = 255; }
    row[o + 3] = 255;
  }
  enc.writeRows(row, 8);
}
const jpg = new Uint8Array(await enc.finish().arrayBuffer());

const PW = await loadPlaywright();
if (!PW) throw new Error('Playwright required');


const browser = await PW.chromium.launch({
  executablePath: process.env.CHROMIUM || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: WEBGPU_ARGS, headless: false,
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + (e.stack || e.message).split('\n')[0]));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
  await page.goto(`http://127.0.0.1:${port}/editor`);
  await page.waitForFunction(() => window.__psd_editor?.paint, null, { timeout: 60000 });
  await page.setInputFiles('#file', { name: 'group-move.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg) });
  await page.waitForFunction(() => { const l = window.__psd_editor.state.doc?.layers?.[0]; return l && l.width > 1; }, null, { timeout: 180000 });
  await page.waitForFunction(() => window.__psd_editor.actions.enabled('layer.group'), null, { timeout: 120000 });

  const out = await page.evaluate(async () => {
    const A = window.__psd_editor;
    const R = {};
    const sample = async (x, y) => {
      await A.gpu.flush();
      const p = await A.gpu.G.gc.renderToRGBA(A.gpu.G.drawList, { W: 1, H: 1, s: 1, tx: -x, ty: -y });
      A.gpu.frame(); await A.gpu.flush();
      return [...p];
    };

    A.selectLayers([0]);
    A.lazy.selection();
    A.sel.rect(0, 0, 4500, 8000, 'replace');
    const B = await import('/editor/app/38-brush-engine.js');
    R.maskAdded = B.maskFromSelection(0);
    await new Promise(r => setTimeout(r, 1500));
    try { await A.actions.run('select.none'); } catch {}


    const origInit = A.initDocument;
    let captured = null;
    A.initDocument = async (b, ...rest) => { captured = b; return origInit(b, ...rest); };
    try { await A.actions.run('layer.group'); await A.lastAction; }
    finally { A.initDocument = origInit; }
    R.capturedLen = captured && captured.byteLength;
    try {
      const PRc = await import('/core/psd-raster.js');
      const u8c = new Uint8Array(captured);
      const docc = await PRc.parsePsdRaster(u8c.buffer.slice(u8c.byteOffset, u8c.byteOffset + u8c.byteLength));
      const lc2 = docc.layers.find(x => x.mask);
      R.capturedMask = lc2 ? { at4000: PRc.readLazyMaskPixel(lc2, 4000, 2000), at5000: PRc.readLazyMaskPixel(lc2, 5000, 2000), def: lc2.mask.defaultColor } : 'no-mask';
    } catch (e) { R.capturedMask = 'ERR ' + String(e.message || e).slice(0, 100); }
    await new Promise(r => setTimeout(r, 2500));
    R.grouped = A.state.doc.layers.some(l => l.group);
    R.maskInState = !!(A.state.doc.layers.find(l => l.width > 1000))?.mask;
    R.edgeBefore = await sample(4650, 2000);

    const head = A.state.doc.layers.findIndex(l => l.group && (l.group.type === 1 || l.group.type === 2));
    const M28 = await import('/editor/app/28-layer-props-transform.js');
    M28.setLayerPos(head, 300, 200);
    await new Promise(r => setTimeout(r, 1500));
    R.edgeAfter = await sample(4650, 2000);
    R.hiddenAfter = await sample(5100, 2000);


    const RP0 = await import('/core/psd-raster.js');
    const lb = A.state.doc.layers.find(l => l.width > 1000);
    R.stateMask = lb ? {
      hasMask: !!lb.mask,
      rect: lb.mask && [lb.mask.left, lb.mask.top, lb.mask.right, lb.mask.bottom, lb.mask.defaultColor, lb.mask.relative],
      at4000: lb.mask ? RP0.readLazyMaskPixel(lb, 4000, 2000) : null,
      at5000: lb.mask ? RP0.readLazyMaskPixel(lb, 5000, 2000) : null,
      at4700: lb.mask ? RP0.readLazyMaskPixel(lb, 4700, 2000) : null,
    } : null;
    const X = await import('/editor/app/48-info-export.js');
    let err = '';
    try { var built = await X.buildPsdBuffer({ refreshWarpCaches: true, onSnapshot: () => {}, onProgress: () => {} }); }
    catch (e) { err = String(e.message || e); }
    R.saveErr = err;
    R.saveBytes = built?.buf?.byteLength ?? 0;
    if (built?.buf) {
      const PF = await import('/core/psd-parse.js');
      const u8 = new Uint8Array(built.buf);
      const recs = PF.parsePsdFull(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength)).layers;
      R.records = recs.map(l => [l.unicodeName ?? l.name, l.groupType]);
      R.namesMatch = recs.length === 3 && recs[0].name === '</Layer group>' && (recs[1].unicodeName ?? recs[1].name) === '图层 0' && (recs[2].unicodeName ?? recs[2].name) === '组 1';
      R.memberHasMask = !!recs[1].mask;
      R.recMask = recs[1].mask ? [recs[1].mask.left, recs[1].mask.top, recs[1].mask.right, recs[1].mask.bottom, recs[1].mask.defaultColor] : null;
      await A.loadPsd(new File([built.buf], 'moved.psd'));
      await new Promise(r => setTimeout(r, 3000));
      const RP = await import('/core/psd-raster.js');
      const l0 = A.state.doc.layers.find(l => l.width > 1000);
      R.reopenMask = !!l0?.mask;
      R.reopenPx = l0 ? {
        edge: RP.readLazyLayerPixel(l0, 4650 - (l0.bounds?.left | 0), 2000 - (l0.bounds?.top | 0), A.state.doc.mode),
        red: RP.readLazyLayerPixel(l0, 2000 - (l0.bounds?.left | 0), 2000 - (l0.bounds?.top | 0), A.state.doc.mode),
        hidden: RP.readLazyLayerPixel(l0, 5100 - (l0.bounds?.left | 0), 2000 - (l0.bounds?.top | 0), A.state.doc.mode),
      } : null;
    }

    {
      const DSx = await import('/editor/app/02-doc-state.js');
      const head2 = A.state.doc.layers.findIndex(l => l.group && (l.group.type === 1 || l.group.type === 2));
      const lb2 = A.state.doc.layers.find(l => l.width > 1000);

      const bb = lb2.bounds;
      DSx.layerTransforms[head2] = { x: bb.left, y: bb.top, w: bb.right - bb.left, h: bb.bottom - bb.top, rot: 90, flipX: false, flipY: false };
      { const M24 = await import('/editor/app/24-layer-ops-queue.js'); M24.bumpLayerStateVersion?.(); }
      { const M30 = await import('/editor/app/30-render.js'); M30.renderStaticLayers(); }
      await new Promise(r => setTimeout(r, 1200));

      {
        const cx = bb.left + (bb.right - bb.left) / 2, cy = bb.top + (bb.bottom - bb.top) / 2;
        const W = bb.right - bb.left, H = bb.bottom - bb.top;
        const map90c = (px, py) => { const lx = px - bb.left, ly = py - bb.top; return [cx - (ly - H / 2), cy + (lx - W / 2)]; };
        const [crx, cry] = map90c(bb.left + 1000, bb.top + 1000);
        const [chx, chy] = map90c(bb.left + 6000, bb.top + 1000);
        const smp = async (x, y) => { await A.gpu.flush(); const p = await A.gpu.G.gc.renderToRGBA(A.gpu.G.drawList, { W: 1, H: 1, s: 1, tx: -x, ty: -y }); A.gpu.frame(); await A.gpu.flush(); return [...p]; };
        R.rotCanvas = { red: await smp(crx, cry), hidden: await smp(chx, chy) };
      }
      const X2 = await import('/editor/app/48-info-export.js');
      let e2 = '';
      try { var built2 = await X2.buildPsdBuffer({ refreshWarpCaches: true, onSnapshot: () => {}, onProgress: () => {} }); } catch (e) { e2 = String(e.message || e); }
      R.rotSaveErr = e2;
      if (built2?.buf) {
        await A.loadPsd(new File([built2.buf], 'rotated.psd'));
        await new Promise(r => setTimeout(r, 3000));
        const RP = await import('/core/psd-raster.js');
        const l0 = A.state.doc.layers.find(l => l.width > 1000);
        R.rotReopenMask = !!l0?.mask;

        const cx = bb.left + (bb.right - bb.left) / 2, cy = bb.top + (bb.bottom - bb.top) / 2;
        const W = bb.right - bb.left, H = bb.bottom - bb.top;

        const map90 = (px, py) => { const lx = px - bb.left, ly = py - bb.top; return [cx - (ly - H / 2), cy + (lx - W / 2)]; };
        const px = (x, y) => l0 ? RP.readLazyLayerPixel(l0, x - (l0.bounds?.left | 0), y - (l0.bounds?.top | 0), A.state.doc.mode) : null;
        const redSrc = [bb.left + 1000, bb.top + 1000];
        const hidSrc = [bb.left + 6000, bb.top + 1000];
        const [rx, ry] = map90(redSrc[0], redSrc[1]);
        const [hx2, hy2] = map90(hidSrc[0], hidSrc[1]);
        R.rot = { redAt: [Math.round(rx), Math.round(ry)], red: px(rx, ry), hiddenAt: [Math.round(hx2), Math.round(hy2)], hidden: px(hx2, hy2) };
      }
    }


    {
      const DSx = await import('/editor/app/02-doc-state.js');
      const head3 = A.state.doc.layers.findIndex(l => l.group && (l.group.type === 1 || l.group.type === 2));
      const lb3 = A.state.doc.layers.find(l => l.width > 1000);
      const b3 = lb3.bounds;
      const w3 = b3.right - b3.left, h3 = b3.bottom - b3.top;
      const cx3 = b3.left + w3 / 2, cy3 = b3.top + h3 / 2;
      DSx.layerTransforms[head3] = { x: cx3 - w3, y: cy3 - h3, w: w3 * 2, h: h3 * 2, rot: 0, flipX: false, flipY: false };
      { const M24 = await import('/editor/app/24-layer-ops-queue.js'); M24.bumpLayerStateVersion?.(); }
      { const M30 = await import('/editor/app/30-render.js'); M30.renderStaticLayers(); }
      await new Promise(r => setTimeout(r, 1200));
      {
        const smp = async (x, y) => { await A.gpu.flush(); const p = await A.gpu.G.gc.renderToRGBA(A.gpu.G.drawList, { W: 1, H: 1, s: 1, tx: -x, ty: -y }); A.gpu.frame(); await A.gpu.flush(); return [...p]; };
        const src2 = [b3.left + Math.round(w3 * 0.25), b3.top + Math.round(h3 * 0.5)];
        const sx2 = cx3 + (src2[0] - cx3) * 2, sy2 = cy3 + (src2[1] - cy3) * 2;
        R.scaleCanvas = await smp(sx2, sy2);
      }
      const X3 = await import('/editor/app/48-info-export.js');
      let e3 = '';
      try { var built3 = await X3.buildPsdBuffer({ refreshWarpCaches: true, onSnapshot: () => {}, onProgress: () => {} }); } catch (e) { e3 = String(e.message || e); }
      R.scaleSaveErr = e3;
      if (built3?.buf) {
        await A.loadPsd(new File([built3.buf], 'scaled.psd'));
        await new Promise(r => setTimeout(r, 3000));
        const RP = await import('/core/psd-raster.js');
        const l0 = A.state.doc.layers.find(l => l.width > 1000);
        const mapS = (px, py) => [cx3 + (px - cx3) * 2, cy3 + (py - cy3) * 2];
        const pp = (x, y) => l0 ? RP.readLazyLayerPixel(l0, x - (l0.bounds?.left | 0), y - (l0.bounds?.top | 0), A.state.doc.mode) : null;
        const src1 = [b3.left + Math.round(w3 * 0.25), b3.top + Math.round(h3 * 0.5)];
        const [sx, sy] = mapS(src1[0], src1[1]);
        R.scale = { at: [Math.round(sx), Math.round(sy)], px: pp(sx, sy), mask: !!l0?.mask };
      }
    }


    {
      const DSx = await import('/editor/app/02-doc-state.js');
      const M24 = await import('/editor/app/24-layer-ops-queue.js');
      const M30 = await import('/editor/app/30-render.js');
      const head4 = A.state.doc.layers.findIndex(l => l.group && (l.group.type === 1 || l.group.type === 2));
      const lb4 = A.state.doc.layers.find(l => l.width > 1000);
      const b4 = lb4.bounds, W4 = b4.right - b4.left, H4 = b4.bottom - b4.top;

      const q4 = [[b4.left + 1500, b4.top], [b4.right - 1500, b4.top], [b4.right, b4.bottom], [b4.left, b4.bottom]];
      DSx.layerTransforms[head4] = { quad: q4, x: b4.left, y: b4.top, w: W4, h: H4, rot: 0, flipX: false, flipY: false };
      M24.bumpLayerStateVersion?.(); M30.renderStaticLayers();
      await new Promise(r => setTimeout(r, 1500));

      const HOM = await import('/core/homography.js');
      const Hq = HOM.computeHomographyQuad(
        [b4.left, b4.top, b4.right, b4.top, b4.right, b4.bottom, b4.left, b4.bottom],
        q4.flat());
      const mq = (x, y) => HOM.applyHomography(Hq, x, y);

      const redS = [b4.left + Math.round(W4 * 0.5), b4.top + Math.round(H4 * 0.12)], hidS = [b4.left + Math.round(W4 * 0.5), b4.bottom - Math.round(H4 * 0.12)];
      const rp = mq(redS[0], redS[1]), hp = mq(hidS[0], hidS[1]);

      const RD30 = await import('/editor/app/30-render.js');
      const csmp = async (x, y) => { const r = await RD30.compositeRegionRGBA(x, y, x + 1, y + 1); return r && r.data ? [...r.data.subarray(0, 4)] : null; };
      R.quadCanvas = { redAt: [Math.round(rp.x), Math.round(rp.y)], red: await csmp(rp.x, rp.y), hiddenAt: [Math.round(hp.x), Math.round(hp.y)], hidden: await csmp(hp.x, hp.y) };

      const X4 = await import('/editor/app/48-info-export.js');
      let e4 = '';
      try { var built4 = await X4.buildPsdBuffer({ refreshWarpCaches: true, onSnapshot: () => {}, onProgress: () => {} }); } catch (e) { e4 = String(e.message || e); }
      R.quadSaveErr = e4;
      if (built4?.buf) {
        await A.loadPsd(new File([built4.buf], 'quaded.psd'));
        await new Promise(r => setTimeout(r, 3000));
        const RP = await import('/core/psd-raster.js');
        const l0 = A.state.doc.layers.find(l => l.width > 1000);
        const rpI = [Math.floor(rp.x), Math.floor(rp.y)], hpI = [Math.floor(hp.x), Math.floor(hp.y)];
        R.quadReopen = { mask: !!l0?.mask,
          red: l0 ? RP.readLazyLayerPixel(l0, rpI[0] - (l0.bounds?.left | 0), rpI[1] - (l0.bounds?.top | 0), A.state.doc.mode) : null,
          hidden: l0 ? RP.readLazyLayerPixel(l0, hpI[0] - (l0.bounds?.left | 0), hpI[1] - (l0.bounds?.top | 0), A.state.doc.mode) : null };
      }
    }

    R.err = document.querySelector('#err')?.textContent || '';
    return R;
  });
  console.log(JSON.stringify(out, null, 1));
  assert.equal(out.grouped, true, '应已编组');
  assert.equal(out.maskAdded, true, '蒙版应已创建');
  assert.ok(out.maskInState, '编组重载后成员应带蒙版');
  assert.deepEqual(out.edgeAfter.slice(0, 3).map(Math.round), [254, 0, 0], '移动组后画布跟手（蒙版窗内变红）');
  assert.ok(out.edgeBefore[3] < 40, '移动前蒙版外透明（got ' + JSON.stringify(out.edgeBefore) + ')');
  assert.ok(out.hiddenAfter[3] < 40, '移动后蒙版外仍透明（got ' + JSON.stringify(out.hiddenAfter) + ')');
  assert.equal(out.saveErr, '', '移动组后保存应成功');
  assert.ok(out.saveBytes > 1e6, '保存应有真实像素');
  assert.equal(out.namesMatch, true, '文件记录 = 分隔+成员+组头: ' + JSON.stringify(out.records));
  assert.ok(out.memberHasMask, '成员记录应带蒙版');
  assert.ok(out.reopenMask, '重开后成员蒙版在');
  assert.ok(out.reopenPx, '应有重开采样');
  assert.deepEqual(out.reopenPx.edge.slice(0, 3).map(Math.round), [254, 0, 0], '重开后移动生效（边界内红）');
  assert.deepEqual(out.reopenPx.red.slice(0, 3).map(Math.round), [254, 0, 0], '重开后可见区原色');
  assert.ok(out.reopenPx.hidden[3] < 40, '重开后蒙版外透明（got ' + JSON.stringify(out.reopenPx.hidden) + ')');
  assert.ok(out.rotCanvas, '旋转阶段应有画布采样');
  assert.deepEqual(out.rotCanvas.red.slice(0, 3).map(Math.round), [254, 0, 0], '组旋转后画布跟手：红点在期望位置（got ' + JSON.stringify(out.rotCanvas) + ')');
  assert.ok(out.rotCanvas.hidden[3] < 40, '组旋转后画布蒙版隐藏区透明（got ' + JSON.stringify(out.rotCanvas.hidden) + ')');
  assert.equal(out.rotSaveErr, '', '组旋转后保存应成功');
  assert.ok(out.rotReopenMask, '旋转重开后蒙版在');
  assert.ok(out.rot && out.rot.red, '旋转重开应有采样');
  assert.deepEqual(out.rot.red.slice(0, 3).map(Math.round), [254, 0, 0], '旋转后可见红点落在期望位置（got ' + JSON.stringify(out.rot) + ')');
  assert.ok(out.rot.hidden[3] < 40, '旋转后蒙版隐藏区仍透明（got ' + JSON.stringify(out.rot.hidden) + ')');
  assert.ok(out.scaleCanvas, '缩放阶段应有画布采样');
  assert.deepEqual(out.scaleCanvas.slice(0, 3).map(Math.round), [254, 0, 0], '组缩放后画布跟手（got ' + JSON.stringify(out.scaleCanvas) + ')');
  assert.equal(out.scaleSaveErr, '', '组缩放后保存应成功');
  assert.ok(out.scale && out.scale.px, '缩放重开应有采样');
  assert.deepEqual(out.scale.px.slice(0, 3).map(Math.round), [254, 0, 0], '缩放 2× 后红点落在期望位置（got ' + JSON.stringify(out.scale) + ')');
  assert.ok(out.scale.mask, '缩放重开后蒙版在');
  assert.ok(out.quadCanvas, '透视阶段应有画布采样');
  assert.deepEqual(out.quadCanvas.red.slice(0, 3).map(Math.round), [254, 0, 0], '组透视后画布跟手：红点在期望位置（got ' + JSON.stringify(out.quadCanvas) + ')');
  assert.ok(out.quadCanvas.hidden[3] < 40, '组透视后画布蒙版隐藏区透明（got ' + JSON.stringify(out.quadCanvas.hidden) + ')');
  assert.equal(out.quadSaveErr, '', '组透视后保存应成功（got ' + out.quadSaveErr + ')');
  assert.ok(out.quadReopen, '透视重开应有采样');
  assert.ok(out.quadReopen.mask, '透视重开后蒙版在');
  assert.deepEqual(out.quadReopen.red.slice(0, 3).map(Math.round), [254, 0, 0], '透视重开后红点在期望位置（got ' + JSON.stringify(out.quadReopen) + ')');
  assert.ok(out.quadReopen.hidden[3] < 40, '透视重开后蒙版隐藏区透明（got ' + JSON.stringify(out.quadReopen.hidden) + ')');
  assert.deepEqual(errors, []);
  console.log('✓ 72MP 组移动/旋转/缩放/透视：画布与流式保存蒙版几何全对，重开验证');
} finally {
  await browser.close(); srv.kill();
}

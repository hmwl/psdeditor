


import assert from 'node:assert/strict';
import { loadPlaywright, WEBGPU_ARGS } from './pw.mjs';
import { createJpegEncoder } from '../../core/jpeg-encode.js';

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

  const out = await page.evaluate(async () => {
    const A = window.__psd_editor;
    const RED = [2000, 2000], GREEN = [4000, 2000];

    const sparsePixelAt = (idx, x, y) => {
      const pp = A.paint.pixelPaint[idx];
      if (!pp?.sparse) return null;
      const t = pp.sparse.tiles.get(`${Math.floor(x / 256) * 256}:${Math.floor(y / 256) * 256}`);
      if (!t) return null;
      const lx = x - (t.x | 0), ly = y - (t.y | 0);
      if (lx < 0 || ly < 0 || lx >= t.width || ly >= t.height) return null;
      const o = (ly * t.width + lx) * 4;
      return [t.data[o], t.data[o + 1], t.data[o + 2], t.data[o + 3]];
    };
    const sample = async (x, y) => {
      await A.gpu.flush();
      const p = await A.gpu.G.gc.renderToRGBA(A.gpu.G.drawList, { W: 1, H: 1, s: 1, tx: -x, ty: -y });
      A.gpu.frame(); await A.gpu.flush();
      return [...p];
    };
    const R = {};
    A.selectLayers([0]); A.selectTool('brush'); A.view.setZoom(1);
    A.paint.setColors([255, 0, 0]);
    await A.paint.stroke([{ x: RED[0], y: RED[1] }, { x: RED[0] + 10, y: RED[1] + 10 }], { size: 40, hardness: 1, plain: true, noSel: true });
    await A.actions.run('layer.new'); await A.lastAction;
    A.selectLayers([1]); A.paint.setColors([0, 255, 0]);
    await A.paint.stroke([{ x: GREEN[0], y: GREEN[1] }, { x: GREEN[0] + 10, y: GREEN[1] + 10 }], { size: 40, hardness: 1, plain: true, noSel: true });


    const DS = await import('/editor/app/02-doc-state.js');
    DS.layerRenames[1] = '图层 0';

    A.selectLayers([1]);
    await A.actions.run('layer.group'); await A.lastAction;
    await new Promise(r => setTimeout(r, 2500));

    const layers = A.state.doc.layers;
    R.names = layers.map(l => l.name);
    const baseIdx = layers.findIndex(l => l?.lazyRasterSource);

    const newIdx = layers.findIndex((l, i) => i !== baseIdx && l && !l.lazyRasterSource && !l.group && l.group?.type !== 3 && l.name === '图层 0');
    R.baseIdx = baseIdx; R.newIdx = newIdx;
    if (baseIdx < 0 || newIdx < 0) return { ...R, fail: '找不到底层或改名层' };


    R.ppDump = Object.entries(A.paint.pixelPaint || {}).map(([k, pp]) => ({
      k, sparse: !!pp?.sparse, tiles: pp?.sparse?.tiles?.size || 0,
      first: pp?.sparse?.tiles ? [...pp.sparse.tiles.keys()][0] : null,
      w: pp?.w || 0, h: pp?.h || 0, left: pp?.left || 0, top: pp?.top || 0,
    }));
    R.bounds = layers.map(l => l.bounds ? `${l.bounds.left},${l.bounds.top}-${l.bounds.right},${l.bounds.bottom}` : null);
    R.dividerGreen = sparsePixelAt(1, GREEN[0], GREEN[1]);
    R.ops = Object.values(A.state.layerOps || {}).map(o => o.op);
    R.baseRed = sparsePixelAt(baseIdx, RED[0], RED[1]);
    R.baseGreen = sparsePixelAt(baseIdx, GREEN[0], GREEN[1]);
    R.newGreen = sparsePixelAt(newIdx, GREEN[0], GREEN[1]);
    R.newRed = sparsePixelAt(newIdx, RED[0], RED[1]);
    R.composite = { red: await sample(RED[0], RED[1]), green: await sample(GREEN[0], GREEN[1]) };
    R.err = document.querySelector('#err')?.textContent || '';


    const X = await import('/editor/app/48-info-export.js');
    let buildErr = '';
    try { var built = await X.buildPsdBuffer(); } catch (e) { buildErr = String(e.message || e); }
    R.builtNotes = built && built.notes ? built.notes : null;
    R.buildErr = buildErr;
    if (built?.buf) {
      await A.loadPsd(new File([built.buf], 'out.psd'));
      await new Promise(r => setTimeout(r, 2500));
      const L2 = A.state.doc.layers;
      R.reopenNames = L2.map(l => l.name);

      const b2 = L2.findIndex(l => l && !l.group && l.group?.type !== 3);
      const n2 = L2.findIndex((l, i) => i !== b2 && l && !l.group && l.group?.type !== 3 && l.name === '图层 0');
      R.reopenIdx = { b2, n2 };
      const RP = await import('/core/psd-raster.js');
      const layerPx = (l, x, y) => {
        if (!l) return null;
        if (l.lazyChannels) return RP.readLazyLayerPixel(l, x - (l.bounds.left | 0), y - (l.bounds.top | 0), A.state.doc.mode);
        if (l.rgba && l.width > 0) {
          const lx = x - (l.bounds.left | 0), ly = y - (l.bounds.top | 0);
          if (lx < 0 || ly < 0 || lx >= l.width || ly >= l.height) return null;
          const o = (ly * l.width + lx) * 4;
          return [l.rgba[o], l.rgba[o + 1], l.rgba[o + 2], l.rgba[o + 3]];
        }
        return null;
      };
      const l0 = L2[b2];
      R.reopenDbg = l0 ? { lazy: !!l0.lazyChannels, comp: !!l0.lazyCompressedChannels, rgba: !!l0.rgba,
        w: l0.width, h: l0.height, bounds: l0.bounds, bps: Object.values(l0.lazyChannels || {})[0]?.bps } : 'no-l0';
      R.reopen = {
        baseRed: layerPx(L2[b2], RED[0], RED[1]),
        baseGreen: layerPx(L2[b2], GREEN[0], GREEN[1]),
        newGreen: layerPx(L2[n2], GREEN[0], GREEN[1]),
        newRed: layerPx(L2[n2], RED[0], RED[1]),
        composite: { red: await sample(RED[0], RED[1]), green: await sample(GREEN[0], GREEN[1]) },
      };
    }
    return R;
  });
  console.log(JSON.stringify(out, null, 1));
  assert.ok(out.baseIdx >= 0 && out.newIdx >= 0, '重载后应找到底层与改名层');
  assert.deepEqual(out.baseRed, [255, 0, 0, 255], '红笔应挂在底层');
  assert.equal(out.baseGreen, null, '底层不应有绿笔瓦片');
  assert.deepEqual(out.newGreen, [0, 255, 0, 255], '绿笔应挂在改名层');
  assert.equal(out.newRed, null, '改名层不应有红笔瓦片');
  assert.deepEqual(out.composite.red, [255, 0, 0, 255], '合成图红笔可见');
  assert.deepEqual(out.composite.green, [0, 255, 0, 255], '合成图绿笔可见');
  assert.equal(out.err, '');
  assert.equal(out.buildErr, '', '重名 + 编组后的完整导出应成功');
  assert.ok(out.reopen, '应有重开结果');
  assert.deepEqual(out.reopen.baseRed, [255, 0, 0, 255], '重开后底层红笔');
  assert.ok(out.reopen.baseGreen && out.reopen.baseGreen[0] > 200 && out.reopen.baseGreen[1] < 60,
    '重开后底层绿笔点仍是红底（绿笔没有烘到底层）');
  assert.deepEqual(out.reopen.newGreen, [0, 255, 0, 255], '重开后改名层绿笔');
  assert.ok(!out.reopen.newRed || out.reopen.newRed[3] === 0, '重开后改名层无红笔');
  assert.deepEqual(out.reopen.composite.red, [255, 0, 0, 255]);
  assert.deepEqual(out.reopen.composite.green, [0, 255, 0, 255]);
  assert.deepEqual(errors, []);
  console.log('✓ 重名图层结构重载：稀疏笔迹按身份各归各层，导出重开后仍在正确的层上');
} finally {
  await browser.close();
}

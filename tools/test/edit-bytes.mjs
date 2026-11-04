




import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { createPsd } = await import(ROOT + '/core/psd-new.js');
const { applyEdits } = await import(ROOT + '/core/psd-edit.js');
const { parsePsdRaster, layerRasterSig } = await import(ROOT + '/core/psd-raster.js');
const md5 = b => crypto.createHash('md5').update(new Uint8Array(b)).digest('hex');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('✓', m); };

const W = 300, H = 200;
{
  const cmyk = createPsd({ width: 2, height: 2, mode: 'cmyk' });
  for (const cmykValue of [[0, 0, 0], [0, 0, 0, 101], 'invalid']) {
    for (const op of [
      { op: 'addFillLayer', kind: 'solid', cmyk: cmykValue },
      { op: 'addFillLayer', kind: 'gradient', gradient: { stops: [{ cmyk: cmykValue, location: 0 }, { cmyk: [0, 0, 0, 0], location: 1 }] } },
    ]) assert.throws(() => applyEdits(cmyk, [op]), /cmyk.*0…100/, 'invalid CMYK values retain a useful validation error');
  }
}
const img = (w, h, f) => { const d = new Uint8Array(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = (y * w + x) * 4, v = f(x, y); d.set(v, q); } return d; };
let base = createPsd({ width: W, height: H, background: 'white', name: 't' });
base = applyEdits(base, [
  { op: 'createLayer', at: 1, name: 'A' },
  { op: 'replaceLayerPixels', index: 1, rgba: { data: img(W, H, (x, y) => [x & 255, (y * 3) & 255, 128, x < 20 ? 0 : 255]), width: W, height: H }, bounds: { top: 0, left: 0, bottom: H, right: W } },
  { op: 'createLayer', at: 2, name: 'B' },
  { op: 'replaceLayerPixels', index: 2, rgba: { data: img(100, 60, () => [10, 200, 30, 200]), width: 100, height: 60 }, bounds: { top: 30, left: 40, bottom: 90, right: 140 } },
]).buffer;
const h0 = md5(base);


const ops = [
  [{ op: 'createLayer', at: 1, name: 'n' }], [{ op: 'setLayerProps', index: 1, opacity: 9, visible: false }], [{ op: 'setLayerProps', index: 2, clipping: true }],
  [{ op: 'deleteLayer', index: 2 }], [{ op: 'newGroup', at: 1, name: 'g' }, { op: 'setLayerProps', index: 0, opacity: 3 }], [{ op: 'groupLayers', indices: [1, 2] }], [],
  [{ op: 'replaceLayerPixels', index: 1, rgba: { data: img(W, H, () => [1, 2, 3, 255]), width: W, height: H }, bounds: { top: 0, left: 0, bottom: H, right: W } }],
];
for (const o of ops) { const r = applyEdits(base, o, { verify: 'fast' }); assert.notEqual(r.buffer, base); }
ok(md5(base) === h0, 'applyEdits 不改调用方的缓冲、产物不共用内存（' + ops.length + ' 组 op）');


const d0 = await parsePsdRaster(base, { strictChannels: false });
const want = new Uint8Array(d0.layers[1].rgba);
for (let y = 50; y < 58; y++) for (let x = 100; x < 180; x++) { const q = (y * W + x) * 4; want[q] = 255 - want[q]; want[q + 3] = 255; }
const r2 = applyEdits(base, [{ op: 'replaceLayerPixels', index: 1, rgba: { data: want, width: W, height: H }, bounds: { top: 0, left: 0, bottom: H, right: W } }]);
const d2 = await parsePsdRaster(r2.buffer, { strictChannels: false });
ok(Buffer.compare(Buffer.from(d2.layers[1].rgba), Buffer.from(want)) === 0, '换像素（复用旧 RLE 行）解出来与写入的像素逐字节相同');
ok(md5(d2.layers[2].rgba) === md5(d0.layers[2].rgba), '其它图层不受影响');


const c1 = applyEdits(base, [{ op: 'createLayer', at: 1, name: 'tmp' }]).buffer;
const back = applyEdits(c1, [{ op: 'deleteLayer', index: 1 }]).buffer;
ok(md5(back) === h0, '新建图层再删掉 = 原文件逐字节不变');
ok(layerRasterSig(base, 2) === layerRasterSig(c1, 3), '图层前面插了一条记录：像素签名不变（结构性重载能认回旧像素）');
const d3 = await parsePsdRaster(applyEdits(base, [{ op: 'createLayer', at: 2, name: 'x' }, { op: 'groupLayers', indices: [1, 2] }]).buffer, { strictChannels: false });
ok(d3.layers.length === 6, '新建 + 编组之后完整解析');



{
  const { parsePsdDocument } = await import(ROOT + '/core/psd-document.js');
  const idsOf = doc => doc.layers.map(l => (l.additional && l.additional.lyid ? l.additional.lyid.id : null));
  const inIds = idsOf(parsePsdDocument(new Uint8Array(base)));
  const out = applyEdits(base, [
    { op: 'createLayer', at: 2, name: 'idNew' },
    { op: 'groupLayers', indices: [1, 2], name: 'idGrp' },
    { op: 'addAdjustmentLayer', kind: 'invert' },
  ]).buffer;
  const outIds = idsOf(parsePsdDocument(new Uint8Array(out)));
  ok(outIds.every(Number.isFinite), '新建 / 编组之后每个图层都有 lyid');
  ok(new Set(outIds).size === outIds.length, '新建 / 编组之后 lyid 全局唯一');
  ok(Math.max(...outIds) > Math.max(...inIds), '新分配 id 从原有最大值之后继续');
}

{
  const out = applyEdits(base, [{ op: 'addAdjustmentLayer', kind: 'curves', values: {
    channels: { r: [[0, 0], [128, 200], [255, 255]], b: [[0, 20], [128, 100], [255, 240]] } } }]).buffer;
  const d = await parsePsdRaster(out, { strictChannels: false });
  const adj = d.layers.find(l => l.adjustment).adjustment;
  const ex = adj.params.extra;
  ok(adj.key === 'curv' && ex.length === 4, '分通道曲线写入四条通道表');
  ok(ex[1].points.some(p => p.input === 128 && p.output === 200), 'channelId 1 的曲线已写入');
  ok(ex[3].points.some(p => p.input === 128 && p.output === 100), 'channelId 3 的曲线已写入');
  assert.throws(() => applyEdits(base, [{ op: 'addAdjustmentLayer', kind: 'curves',
    values: { points: [[0, 0], [255, 255]], channels: { r: [[0, 0], [255, 255]] } } }]), /二选一/);
  assert.throws(() => applyEdits(base, [{ op: 'addAdjustmentLayer', kind: 'curves', values: { channels: {} } }]), /至少要给/);
}


{
  const fs2 = await import('node:fs');
  const corpus = path.join(ROOT, 'corpus/real/probe-lab-ramps.psd');
  if (fs2.existsSync(corpus)) {
    const labBuf = fs2.readFileSync(corpus);
    const mk = (r, g, b) => { const d = new Uint8Array(100); const o = new Uint8Array(400); for (let i = 0; i < 100; i++) { o[i * 4] = r; o[i * 4 + 1] = g; o[i * 4 + 2] = b; o[i * 4 + 3] = 255; } return { data: Array.from(o), width: 10, height: 10 }; };
    for (const [name, rgb] of [['red', [255, 0, 0]], ['green', [0, 255, 0]], ['blue', [0, 0, 255]]]) {
      const out = applyEdits(labBuf.buffer.slice(labBuf.byteOffset, labBuf.byteOffset + labBuf.length), [
        { op: 'createLayer', at: 2, name },
        { op: 'replaceLayerPixels', index: 2, rgba: mk(...rgb), bounds: { top: 0, left: 0, bottom: 10, right: 10 } },
      ]).buffer;
      const d = await parsePsdRaster(out, { strictChannels: false, keepNativePlanes: true });
      const L = d.layers.find(x => x.name === name).nativePlanes;
      const disp = [0, 0, 0];
      const { labFloatToRgb8 } = await import(ROOT + '/core/color-convert.js');
      labFloatToRgb8(L[0][0] / 255 * 100, L[1][0] - 128, L[2][0] - 128, disp);
      for (let c = 0; c < 3; c++) assert.ok(Math.abs(disp[c] - rgb[c]) <= 12, `Lab 写入 ${name}：显示 ${disp} vs 期望 ${rgb}`);
    }
  }
}


{
  const { parsePsdFull } = await import(ROOT + '/core/psd-parse.js');
  const P = parsePsdFull(base), L = P.layers[1], s = P.sections;
  const data = new Uint8Array([0, 0, 0, 1, 0x38, 0x42, 0x49, 0x4d, 0x63, 0x6d, 0x6e, 0x53, 0, 0, 0, 7, 0, 0, 0, 0, 1, 0, 0, 0]);   
  const blk = new Uint8Array(12 + data.length); blk.set([0x38, 0x42, 0x49, 0x4d, 0x6c, 0x72, 0x46, 0x58]); new DataView(blk.buffer).setUint32(8, data.length); blk.set(data, 12);
  const src = new Uint8Array(base), ext = new DataView(base).getUint32(L.extraLenOffset), at = L.extraLenOffset + 4 + ext;
  const out = new Uint8Array(src.length + blk.length); out.set(src.subarray(0, at)); out.set(blk, at); out.set(src.subarray(at), at + blk.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(L.extraLenOffset, ext + blk.length); dv.setUint32(s.layerInfoLenOffset, dv.getUint32(s.layerInfoLenOffset) + blk.length); dv.setUint32(s.lmiLenOffset, dv.getUint32(s.lmiLenOffset) + blk.length);
  const t0 = Date.now(); const q = parsePsdFull(out.buffer); const d4 = await parsePsdRaster(out.buffer, { strictChannels: false });
  ok(Date.now() - t0 < 5000 && q.layers.length === 3 && !q.layers[1]._error && d4.layers.length === 3, '带旧版 lrFX 效果块的文件正常解析（不卡死）');
}

console.log(`edit-bytes ✓ ${n} 项`);

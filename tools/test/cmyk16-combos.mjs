







import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compositeCMYK } from '../../core/cmyk-compose.js';
import { applyEdits } from '../../core/psd-edit.js';
import { parsePsdRaster } from '../../core/psd-raster.js';
import { writePsd } from '../../core/psd-write.js';
import { buildAdjustmentLut } from '../../core/adjust.js';

let n = 0;
const ok = msg => { n++; console.log(`  ✓ ${msg}`); };


function px(depth, values, { width = 1, height = 1, alpha = null, left = 0, top = 0 } = {}) {
  const max = depth === 16 ? 65535 : 255, Type = depth === 16 ? Uint16Array : Uint8Array;
  const len = width * height;
  const planes = {};
  for (let c = 0; c < 4; c++) {
    const v = values[c];
    planes[c] = Type.from({ length: len }, (_, i) => Array.isArray(v) ? v[i] : v);
  }
  planes[-1] = Type.from({ length: len }, (_, i) => alpha ? (Array.isArray(alpha) ? alpha[i] : alpha) : max);
  return { bounds: { left, top, right: left + width, bottom: top + height }, width, height, opacity: 255, blendMode: 'norm', nativePlanes: planes };
}
const mixerRows = rows => ({ adjustment: { key: 'mixr', params: { version: 1, monochrome: false, channels: rows } } });


{


  const doc = { width: 1, height: 1, depth: 16, mode: 4, layers: [
    px(16, [32896, 16384, 49152, 65535]),
    mixerRows([[115, -15, 10, 0, 3], [5, 100, 0, 0, 0], [0, 5, 105, 0, 0], [40, 20, 10, 0, 18]]),
  ] };
  const out = compositeCMYK(doc);
  assert.equal(out.supported, true, JSON.stringify(out.reasons || out));
  const ideal = [31768.45, 14752.05, 45875.3, 29214.6];
  for (let c = 0; c < 4; c++) {
    assert.equal(out.planes[c][0], Math.trunc(ideal[c]), `mixr16 平面 ${c}（实现口径精确锁）`);
    assert.ok(Math.abs(out.planes[c][0] - ideal[c]) <= 1, `mixr16 平面 ${c} 距浮点理想 ≤1`);
  }
  ok('16 位 mixr 四输出公式（含黑版行 + 常数）精确锁');
}
{



  const monoRows = () => [[60, 30, 10, 0, 5], [60, 30, 10, 0, 5], [60, 30, 10, 0, 5], [60, 30, 10, 0, 5]];
  const doc = { width: 1, height: 1, depth: 16, mode: 4, layers: [
    px(16, [32896, 16384, 49152, 65535]),
    mixerRows(monoRows()),
  ] };
  doc.layers[1].adjustment.params.monochrome = true;
  const out = compositeCMYK(doc);
  assert.equal(out.supported, true);
  const t = Math.max(0, Math.min(65535, ((65535 - 32896) * 60 + (65535 - 16384) * 30 + (65535 - 49152) * 10) / 100 + 5 * 65535 / 100));
  assert.equal(out.planes[3][0], Math.trunc(65535 - t), 'mono 总墨量写 K（下取整）');
  assert.equal(out.planes[0][0], 65535, 'mono C 清为零墨');
  assert.equal(out.planes[1][0], 65535, 'mono M 清为零墨');
  assert.equal(out.planes[2][0], 65535, 'mono Y 清为零墨');

  const neg = { width: 1, height: 1, depth: 16, mode: 4, layers: [
    px(16, [0, 65535, 65535, 65535]),
    mixerRows([[-20, 120, 40, 0, -10], [-20, 120, 40, 0, -10], [-20, 120, 40, 0, -10], [-20, 120, 40, 0, -10]]),
  ] };
  neg.layers[1].adjustment.params.monochrome = true;
  const outNeg = compositeCMYK(neg);
  assert.equal(outNeg.supported, true);
  for (let c = 0; c < 4; c++) assert.equal(outNeg.planes[c][0], 65535, `mono 负夹取 c${c}`);
  ok('16 位 mixr 单色 = 总墨量写 K、C/M/Y 零墨（PS 真值锁定）');
}
{

  const rows = [[115, -15, 10, 0, 3], [5, 100, 0, 0, 0], [0, 5, 105, 0, 0], [0, 0, 0, 0, 0]];
  const v8 = [128, 64, 192, 255];
  const o8 = compositeCMYK({ width: 1, height: 1, depth: 8, mode: 4, layers: [px(8, v8), mixerRows(rows)] });
  const o16 = compositeCMYK({ width: 1, height: 1, depth: 16, mode: 4, layers: [px(16, v8.map(v => v * 257)), mixerRows(rows)] });
  assert.equal(o8.supported, true); assert.equal(o16.supported, true);
  for (let c = 0; c < 4; c++) assert.ok(Math.abs(o16.planes[c][0] - o8.planes[c][0] * 257) <= 258, `深度同口径 平面 ${c}`);
  ok('mixr 8↔16 位同口径（16 位按 max 缩放）');
}



for (const depth of [8, 16]) {
  for (const mode of ['scrn', 'lite', 'dark']) {
    const doc = { width: 1, height: 1, depth, mode: 4, layers: [px(depth, [200, 150, 100, 50]), { adjustment: { key: 'nvrt', params: {} }, blendMode: mode }] };
    const out = compositeCMYK(doc);
    assert.equal(out.supported, true, `${depth} 位调整层 ×${mode} 已放行（PS 判定一致）`);
  }
  for (const mode of ['norm', 'mul ']) {
    const doc = { width: 1, height: 1, depth, mode: 4, layers: [px(depth, [200, 150, 100, 50]), { adjustment: { key: 'nvrt', params: {} }, blendMode: mode }] };
    const out = compositeCMYK(doc);
    assert.equal(out.supported, true, `${depth} 位调整层 ×${mode}（PS 已验证口径）应放行`);
  }
}
ok('调整层混合模式守卫：放行 norm/mul/scrn/lite/dark（PS 判定一致，8/16 位）');


{
  const W = 260, H = 160, max = 255;
  const baseVals = [0, 1, 2, 3].map(c => Array.from({ length: W * H }, (_, i) => (i * 7 + c * 51) & 255));
  const partial = { bounds: { left: 0, top: 0, right: 130, bottom: 160 }, width: 130, height: 160, opacity: 255, blendMode: 'norm',
    nativePlanes: { 0: new Uint8Array(130 * 160).fill(255), 1: new Uint8Array(130 * 160).fill(255), 2: new Uint8Array(130 * 160).fill(255), 3: new Uint8Array(130 * 160).fill(127), [-1]: new Uint8Array(130 * 160).fill(255) } };
  const lut = buildAdjustmentLut({ type: 'posterize', levels: 4 }).r;
  const eff = 180 / 255;
  const doc = { width: W, height: H, depth: 8, mode: 4, layers: [
    { bounds: { left: 0, top: 0, right: W, bottom: H }, width: W, height: H, opacity: 255, blendMode: 'norm',
      nativePlanes: Object.fromEntries([[0, Uint8Array.from(baseVals[0])], [1, Uint8Array.from(baseVals[1])], [2, Uint8Array.from(baseVals[2])], [3, Uint8Array.from(baseVals[3])], [-1, new Uint8Array(W * H).fill(255)]]) },
    partial,
    { adjustment: { key: 'nvrt', params: {} }, clipping: true, opacity: 180 },
    { adjustment: { key: 'post', params: { levels: 4 } }, clipping: true },
  ] };
  const out = compositeCMYK(doc);
  assert.equal(out.supported, true, JSON.stringify(out.reasons || out));
  for (let i = 0; i < W * H; i++) {
    const clipped = (i % W) < 130;
    for (let c = 0; c < 4; c++) {
      const before = clipped ? (c === 3 ? 127 : 255) : baseVals[c][i];
      const inv = Math.round(before + (max - 2 * before) * eff);
      const want = clipped ? max - lut[Math.round(max - inv)] : before;
      assert.equal(out.planes[c][i], want, `两剪贴叠加 (${i % W},${(i / W) | 0}) c${c}`);
    }
  }
  ok('8 位两个剪贴调整层叠加（反相180 + 色调分离，逐像素锁）');

  const noBase = compositeCMYK({ width: 1, height: 1, depth: 8, mode: 4, layers: [
    { adjustment: { key: 'nvrt', params: {} } }, { adjustment: { key: 'curv', params: { extra: [{ channelId: 0, points: [{ input: 0, output: 0 }, { input: 255, output: 255 }] }] } }, clipping: true },
  ] });
  assert.equal(noBase.supported, false);
  assert.match(noBase.reasons.join(';'), /缺少可裁剪的基底/);
  ok('剪贴调整缺基底 → 拒绝');
}
{

  const W = 260, H = 160, max = 65535;
  const baseVals = [0, 1, 2, 3].map(c => Array.from({ length: W * H }, (_, i) => ((i * 7 + c * 51) % 256) * 257));
  const lut = buildAdjustmentLut({ type: 'posterize', levels: 4 }).r;
  const eff = 180 / 255;
  const doc = { width: W, height: H, depth: 16, mode: 4, layers: [
    { bounds: { left: 0, top: 0, right: W, bottom: H }, width: W, height: H, opacity: 255, blendMode: 'norm',
      nativePlanes: Object.fromEntries([[0, Uint16Array.from(baseVals[0])], [1, Uint16Array.from(baseVals[1])], [2, Uint16Array.from(baseVals[2])], [3, Uint16Array.from(baseVals[3])], [-1, new Uint16Array(W * H).fill(max)]]) },
    { bounds: { left: 0, top: 0, right: 130, bottom: 160 }, width: 130, height: 160, opacity: 255, blendMode: 'norm',
      nativePlanes: { 0: new Uint16Array(130 * 160).fill(max), 1: new Uint16Array(130 * 160).fill(max), 2: new Uint16Array(130 * 160).fill(max), 3: new Uint16Array(130 * 160).fill(127 * 257), [-1]: new Uint16Array(130 * 160).fill(max) } },
    { adjustment: { key: 'nvrt', params: {} }, clipping: true, opacity: 180 },
    { adjustment: { key: 'post', params: { levels: 4 } }, clipping: true },
  ] };
  const out = compositeCMYK(doc);
  assert.equal(out.supported, true, JSON.stringify(out.reasons || out));
  for (let i = 0; i < W * H; i++) {
    const clipped = (i % W) < 130;
    for (let c = 0; c < 4; c++) {
      const before = clipped ? (c === 3 ? 127 * 257 : max) : baseVals[c][i];
      const inv = Math.round(before + (max - 2 * before) * eff);
      const want = clipped ? max - lut[Math.round((max - inv) * 255 / max)] * max / 255 : before;
      assert.equal(out.planes[c][i], want, `16 位两剪贴 (${i % W},${(i / W) | 0}) c${c}`);
    }
  }
  ok('16 位两个剪贴调整层叠加（逐像素锁）');
}


{
  const invOf = () => ({ adjustment: { key: 'nvrt', params: {} } });
  const bg = depth => px(depth, [200, 150, 100, 50]);

  const doc128 = { width: 1, height: 1, depth: 8, mode: 4, layers: [bg(8), { group: { type: 3 } }, invOf(), { group: { type: 2, blendKey: 'pass' }, opacity: 128 }] };
  const out = compositeCMYK(doc128);
  assert.equal(out.supported, true, JSON.stringify(out.reasons || out));
  const op = 128 / 255;
  for (let c = 0; c < 4; c++) {
    const before = [200, 150, 100, 50][c], after = 255 - before;
    assert.equal(out.planes[c][0], Math.round(before * (1 - op) + after * op), `passop×调整 c${c}`);
  }
  ok('passop 组内调整 = 组内生效后按组不透明度混回');

  const flat = compositeCMYK({ width: 1, height: 1, depth: 8, mode: 4, layers: [bg(8), { group: { type: 3 } }, invOf(), { group: { type: 2, blendKey: 'pass' } }] });
  const direct = compositeCMYK({ width: 1, height: 1, depth: 8, mode: 4, layers: [bg(8), invOf()] });
  assert.equal(flat.supported && direct.supported, true);
  for (let c = 0; c < 4; c++) assert.equal(flat.planes[c][0], direct.planes[c][0]);
  ok('pass 组（100%）内调整 ≡ 取消分组');

  const docIso = { width: 1, height: 1, depth: 8, mode: 4, layers: [
    bg(8), { group: { type: 3 } }, px(8, [255, 255, 255, 127]), invOf(), { group: { type: 2, blendKey: 'mul ' }, opacity: 200 },
  ] };
  const iso = compositeCMYK(docIso);
  assert.equal(iso.supported, true, JSON.stringify(iso.reasons || iso));
  const sa = 200 / 255;
  for (let c = 0; c < 4; c++) {
    const cb = [200, 150, 100, 50][c] / 255;
    const cs = (c === 3 ? 255 - 127 : 255 - 255) / 255;
    const b = cb * cs;
    const want = Math.round(255 * ((1 - sa) * cb + sa * b));
    assert.equal(iso.planes[c][0], want, `isol×mul×调整 c${c}`);
    assert.equal(iso.alpha[0], 255);
  }
  ok('isol 组（mul 头 200%）内像素层 + 调整');
}


{
  const ID = [[0, 0], [255, 255]];
  const COMP = [[0, 0], [128, 150], [255, 255]];
  const CPTS = [[0, 40], [255, 255]];
  const KPTS = [[0, 0], [255, 200]];
  const pts = { 0: COMP, 1: CPTS, 2: ID, 3: ID, 4: KPTS };
  const lut = id => buildAdjustmentLut({ type: 'curves', channels: { rgb: pts[id] }, interpolation: 'spline' }).r;
  const doc = { width: 1, height: 1, depth: 8, mode: 4, layers: [
    px(8, [128, 64, 192, 0]),
    { adjustment: { key: 'curv', params: { isMap: false, version: 1, countMap: 31,
      channels: [0, 1, 2, 3, 4].map(id => ({ points: pts[id].map(p => ({ input: p[0], output: p[1] })) })),
      extraSig: 'Crv ', extraVersion: 4, extra: [0, 1, 2, 3, 4].map(id => ({ channelId: id, points: pts[id].map(p => ({ input: p[0], output: p[1] })) })) } } },
  ] };
  const out = compositeCMYK(doc);
  assert.equal(out.supported, true, JSON.stringify(out.reasons || out));
  const comp = lut(0), ownC = lut(1), ownK = lut(4);
  const want = [comp[ownC[128]], comp[64], comp[192], comp[ownK[0]]];
  for (let c = 0; c < 4; c++) assert.equal(out.planes[c][0], want[c], `分通道曲线 c${c}（先本通道后复合）`);
  ok('分通道曲线：C/K 各自的表、M/Y 走复合表，合并顺序 = comp[own]');

  const compOnly = compositeCMYK({ width: 1, height: 1, depth: 8, mode: 4, layers: [
    px(8, [128, 64, 192, 0]),
    { adjustment: { key: 'curv', params: { isMap: false, version: 1, countMap: 15,
      channels: [0, 1, 2, 3].map(id => ({ points: (id ? ID : COMP).map(p => ({ input: p[0], output: p[1] })) })),
      extraSig: 'Crv ', extraVersion: 4, extra: [0, 1, 2, 3].map(id => ({ channelId: id, points: (id ? ID : COMP).map(p => ({ input: p[0], output: p[1] })) })) } } },
  ] });
  assert.equal(compOnly.supported, true);
  for (let c = 0; c < 4; c++) assert.equal(compOnly.planes[c][0], comp[[128, 64, 192, 0][c]], `复合-only 曲线 c${c}`);
  ok('复合-only 曲线仍全平面（旧用例口径不变）');
}


{
  const base = fs.readFileSync(new URL('../../corpus/real/probe-cmyk-ramps.psd', import.meta.url));
  const { buffer } = applyEdits(base, [{ op: 'addAdjustmentLayer', kind: 'curves', values: { channels: { c: [[0, 40], [255, 255]], k: [[0, 0], [255, 200]] } } }]);
  const doc = await parsePsdRaster(buffer, { keepNativePlanes: true, strictChannels: true });
  const adj = doc.layers.map(l => l.adjustment).find(Boolean);
  assert.equal(adj.key, 'curv');
  assert.equal(adj.params.channels.length, 5, 'CMYK 曲线块应写 5 条通道');
  assert.equal(adj.params.countMap, 31);
  assert.deepEqual(adj.params.extra.map(e => e.channelId), [0, 1, 2, 3, 4]);
  assert.deepEqual(adj.params.extra[1].points, [{ output: 40, input: 0 }, { output: 255, input: 255 }]);
  ok('写入器：CMYK 文档写 5 条曲线通道（countMap 31 / channelId 0…4）');
  assert.throws(() => applyEdits(base, [{ op: 'addAdjustmentLayer', kind: 'curves', values: { channels: { r: [[0, 0], [255, 255]] } } }]), /不认识/,
    'CMYK 文档里给 r/g/b 应报错而不是静默当 C/M/Y');
  ok('写入器：CMYK 文档拒绝 r/g/b 通道键');

  const rgb = writePsd({ width: 4, height: 4, layers: [{ name: 'a', bounds: { left: 0, top: 0, right: 4, bottom: 4 }, rgba: new Uint8ClampedArray(4 * 4 * 4).fill(128) }], composite: new Uint8ClampedArray(4 * 4 * 4).fill(128) });
  const rgbBuf = applyEdits(rgb, [{ op: 'addAdjustmentLayer', kind: 'curves', values: { channels: { r: [[0, 30], [255, 255]] } } }]).buffer;
  const rgbDoc = await parsePsdRaster(rgbBuf, { keepNativePlanes: true, strictChannels: true });
  const rgbAdj = rgbDoc.layers.map(l => l.adjustment).find(Boolean);
  assert.equal(rgbAdj.params.channels.length, 4);
  assert.equal(rgbAdj.params.countMap, 15);
  ok('写入器：RGB 文档曲线仍 4 条通道（无回归）');
}

console.log(`\ncmyk16-combos: ${n} 组断言全部通过`);

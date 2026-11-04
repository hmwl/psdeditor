import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { parsePsdRaster } from '../../core/psd-raster.js';
import { compositeFloat32, floatCompositeRGBA } from '../../core/float-compose.js';
import { applyAdjustment, buildAdjustmentLut } from '../../core/adjust.js';
import { colorBalanceCurve } from '../../core/color-balance-curves.js';
import { floatToDisplayByte, displayByteToFloat } from '../../core/color-convert.js';
import { decodePNG } from '../../core/formats/png.js';



















const ROOT = path.resolve(import.meta.dirname, '../..');
const readRaw = n => { const b = fs.readFileSync(path.join(ROOT, n)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
function enc(x) { return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055; }
const quant = v => v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);

const pixelRGB = (r, g, b) => ({ width: 1, height: 1, bounds: { left: 0, top: 0, right: 1, bottom: 1 },
  opacity: 255, blendMode: 'norm', nativePlanes: { 0: Float32Array.of(displayByteToFloat(r)), 1: Float32Array.of(displayByteToFloat(g)),
    2: Float32Array.of(displayByteToFloat(b)), [-1]: Float32Array.of(1) } });
function grayLayer(vs) {
  return { width: vs.length, height: 1, bounds: { left: 0, top: 0, right: vs.length, bottom: 1 },
    opacity: 255, blendMode: 'norm',
    nativePlanes: { 0: Float32Array.from(vs.map(displayByteToFloat)), 1: Float32Array.from(vs.map(displayByteToFloat)),
      2: Float32Array.from(vs.map(displayByteToFloat)), [-1]: Float32Array.from(vs.map(() => 1)) } };
}
const doc32 = layers => ({ width: layers[0].width, height: 1, mode: 3, depth: 32, layers });
const adjLayer = (key, params, extra = {}) => ({ width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 },
  opacity: 255, blendMode: 'norm', adjustment: { key, params }, ...extra });
const px = (img, x) => { const q = x * 4; return [img.data[q], img.data[q + 1], img.data[q + 2]]; };

const expectInterp = (lut, v) => {
  const t = Math.min(255, Math.max(0, v * 255));
  const i = t | 0, f = t - i;
  const o = i >= 255 ? lut[255] : lut[i] + (lut[i + 1] - lut[i]) * f;
  return o >= 255 ? 255 : o <= 0 ? 0 : Math.round(enc(o / 255) * 255);
};

const levelsCont = (t, per) => {
  const span = per.highlightInput - per.shadowInput || 255;
  const x = (t - per.shadowInput) / span;
  const y = Math.sign(x) * Math.pow(Math.abs(x), 1 / (per.gamma || 1));
  return y * (per.highlightOutput - per.shadowOutput) + per.shadowOutput;
};
const at = (curve, x) => { if (x <= 0) return curve[0]; if (x >= 255) return curve[255]; const i = x | 0, f = x - i; return curve[i] * (1 - f) + curve[i + 1] * f; };


{
  const nat = compositeFloat32(doc32([pixelRGB(96, 160, 234), adjLayer('brit', { brightness: 20, contrast: 30 })]));
  assert.ok(nat.supported, 'brit（旧式）应原生合成：' + JSON.stringify(nat.reasons));
  assert.deepEqual(px(floatCompositeRGBA(nat), 0), [73, 170, 255], '旧式 BC b20/c30（bcleg-32 PS 真值）');
  const natHDR = compositeFloat32(doc32([pixelRGB(255, 0, 128), adjLayer('brit', { brightness: 20, contrast: 30 })]));
  assert.deepEqual(px(floatCompositeRGBA(natHDR), 0), [255, 0, 125], 'HDR/0 端：不夹取浮点公式');
  const natNeg = compositeFloat32(doc32([pixelRGB(96, 160, 234), adjLayer('brit', { brightness: -40, contrast: 0 })]));
  assert.deepEqual(px(floatCompositeRGBA(natNeg), 0)[0], 0, '负端不夹取：线性值可 <0，显示为 0');
}

{
  const vals = [0, 26, 77, 128, 179, 230, 255];
  const check = (adj, params, lut, label) => {
    const nat = compositeFloat32(doc32([grayLayer(vals), adjLayer(adj, params)]));
    assert.ok(nat.supported, label + ' 应原生合成：' + JSON.stringify(nat.reasons));
    const img = floatCompositeRGBA(nat);
    for (let i = 0; i < vals.length; i++)
      assert.equal(px(img, i)[0], expectInterp(lut.r, displayByteToFloat(vals[i])), `${label} 口径 x=${vals[i]}`);
  };
  check('CgEd', { desc: { Brgh: 20, Cntr: 30, useLegacy: false } },
    buildAdjustmentLut({ type: 'brightnessContrast', brightness: 20, contrast: 30, useLegacy: false }), 'CgEd 新式（插值）');
  check('curv', { channels: [{ channelId: 0, points: [[0, 0], [64, 48], [128, 140], [192, 216], [255, 255]] }] },
    buildAdjustmentLut({ type: 'curves', channels: { rgb: [[0, 0], [64, 48], [128, 140], [192, 216], [255, 255]] } }), 'curv（插值）');
}

{
  const vals = [0, 26, 77, 128, 179, 230, 255];
  const per = { shadowInput: 16, highlightInput: 240, gamma: 1.2, shadowOutput: 8, highlightOutput: 250 };
  const nat = compositeFloat32(doc32([grayLayer(vals), adjLayer('levl', { records: [
    { shadowInput: 16, highlightInput: 240, midtoneInput: 120, shadowOutput: 8, highlightOutput: 250 }] })]));
  assert.ok(nat.supported, 'levl 应原生合成：' + JSON.stringify(nat.reasons));
  const img = floatCompositeRGBA(nat);
  for (let i = 0; i < vals.length; i++) {
    const o = levelsCont(displayByteToFloat(vals[i]) * 255, per);
    const want = o >= 255 ? 255 : o <= 0 ? 0 : Math.round(enc(o / 255) * 255);
    assert.equal(px(img, i)[0], want, `levl 连续公式 x=${vals[i]}`);
  }
}

{
  const vals = [0, 26, 77, 128, 179, 230, 255];
  const lut = buildAdjustmentLut({ type: 'exposure', exposure: 0.5, offset: 0.02, gamma: 1 });
  const nat = compositeFloat32(doc32([grayLayer(vals), adjLayer('expA', { exposure: 0.5, offset: 0.02, gamma: 1 })]));
  assert.ok(nat.supported, 'expA 应原生合成：' + JSON.stringify(nat.reasons));
  const img = floatCompositeRGBA(nat);
  for (let i = 0; i < vals.length; i++) {
    const o = lut.r[floatToDisplayByte(displayByteToFloat(vals[i]))];
    const want = Math.max(0, Math.min(255, Math.round(enc(displayByteToFloat(o)) * 255)));
    assert.equal(px(img, i)[0], want, `expA 口径 x=${vals[i]}`);
  }
}

{
  const vals = [0, 26, 77, 128, 179, 230, 255];
  const cases = [
    ['blwh', { desc: { 'Rd  ': 60, Yllw: 40, 'Grn ': 50, 'Cyn ': 40, 'Bl  ': 30, Mgnt: 70 } },
      { type: 'blackWhite', red: 60, yellow: 40, green: 50, cyan: 40, blue: 30, magenta: 70 }],
    ['hue2', { master: [30, -25, 10] }, { type: 'hueSaturation', hue: 30, saturation: -25, lightness: 10 }],
  ];
  for (const [key, params, ref] of cases) {
    const nat = compositeFloat32(doc32([grayLayer(vals), adjLayer(key, params)]));
    assert.ok(nat.supported, key + ' 应原生合成：' + JSON.stringify(nat.reasons));
    const img = floatCompositeRGBA(nat);
    for (let i = 0; i < vals.length; i++) {
      const u = quant(displayByteToFloat(vals[i]));
      const rgba = new Uint8ClampedArray([u, u, u, 255]);
      const o = applyAdjustment(rgba, 1, 1, ref);
      const want = o[0] >= 255 ? 255 : o[0] <= 0 ? 0 : Math.round(enc(o[0] / 255) * 255);
      assert.equal(px(img, i)[0], want, `${key} 口径 x=${vals[i]}`);
    }
  }
}

{
  const vals = [0, 26, 77, 128, 179, 230, 255];
  const AP = { shadows: [10, -10, 0], midtones: [20, 0, -20], highlights: [0, 10, -10] };
  const S = AP.shadows.map(a => colorBalanceCurve('shadows', a));
  const M = AP.midtones.map(a => colorBalanceCurve('midtones', a));
  const H = AP.highlights.map(a => colorBalanceCurve('highlights', a));
  const nat = compositeFloat32(doc32([grayLayer(vals), adjLayer('blnc', { ...AP, preserveLuminosity: false })]));
  assert.ok(nat.supported, 'blnc 应原生合成：' + JSON.stringify(nat.reasons));
  const img = floatCompositeRGBA(nat);
  for (let i = 0; i < vals.length; i++) {
    const t = displayByteToFloat(vals[i]) * 255;
    const o = at(H[0], at(M[0], at(S[0], t)));
    const want = o >= 255 ? 255 : o <= 0 ? 0 : Math.round(enc(o / 255) * 255);
    assert.equal(px(img, i)[0], want, `blnc 浮点链 x=${vals[i]}`);
  }

  const natLP = compositeFloat32(doc32([pixelRGB(96, 160, 234), adjLayer('blnc', { ...AP, preserveLuminosity: true })]));
  assert.equal(natLP.supported, false, 'LP 开的 32 位 blnc 必须拒绝');
}

{
  const vals = [96, 160, 234];
  const base = () => doc32([pixelRGB(...vals)]);
  const baseDisp = () => px(floatCompositeRGBA(compositeFloat32(base())), 0);

  for (const [key, params] of [['nvrt', {}], ['post', { levels: 4 }], ['thrs', { level: 128 }], ['grdm', {}], ['vibA', { desc: { vibrance: 40 } }]]) {
    const nat = compositeFloat32(doc32([pixelRGB(...vals), adjLayer(key, params)]));
    assert.ok(nat.supported, `${key} 应按 PS32 口径忽略（不拒绝）`);
    assert.deepEqual(px(floatCompositeRGBA(nat), 0), baseDisp(), `${key} 忽略后像素不变`);
  }

  for (const [key, params] of [
    ['phfl', { version: 2, colorSpace: 0, color: [255 * 257, 180 * 257, 80 * 257, 0], density: 40 }],
    ['selc', { method: 0, plates: Array.from({ length: 10 }, () => [0, 0, 0, 0]) }]]) {
    const nat = compositeFloat32(doc32([pixelRGB(...vals), adjLayer(key, params)]));
    assert.equal(nat.supported, false, `${key} 32 位口径未标定，必须拒绝走回退`);
    assert.ok(nat.reasons.some(r => r.includes('32 位口径未标定')), `${key} 拒绝理由应说明未标定：${nat.reasons}`);
  }

  for (const extra of [
    { clipping: true },
    { blendMode: 'mul ' },
    { mask: { width: 1, height: 1, disabled: false, left: 0, top: 0, feather: 4 } },
  ]) {
    const nat = compositeFloat32(doc32([pixelRGB(...vals), adjLayer('brit', { brightness: 20, contrast: 30 }, extra)]));
    assert.equal(nat.supported, false, `brit + ${JSON.stringify(Object.keys(extra))} 必须拒绝`);
  }
}

{
  const adj = adjLayer('brit', { brightness: 20, contrast: 30 },
    { opacity: 180, mask: { width: 1, height: 1, disabled: false, left: 0, top: 0, defaultColor: 255 },
      nativePlanes: { [-2]: Float32Array.of(0.5) } });
  const nat = compositeFloat32(doc32([pixelRGB(96, 160, 234), adj]));
  assert.ok(nat.supported, 'brit + 蒙版 + 不透明度应原生合成：' + JSON.stringify(nat.reasons));

  assert.deepEqual(px(floatCompositeRGBA(nat), 0), [89, 164, 245], '蒙版×不透明度在线性浮点上混合');
}

{
  const truths = [
    ['tools/ps-probe/rea/deep16-out/bcleg-32', 0, 0],
    ['tools/ps-probe/rea/float32-grid-out/float32-brit', 0, 7],
    ['tools/ps-probe/rea/float32-grid-out/float32-levl', 0, 5],
    ['tools/ps-probe/rea/float32-grid-out/float32-blwh', 0, 2],
    ['tools/ps-probe/rea/float32-grid-out/float32-hue2', 0, 2],
    ['tools/ps-probe/rea/float32-grid-out/float32-expA', 0, 5],
    ['tools/ps-probe/rea/float32-grid-out/float32-brit-maskop', 0, 6],
    ['tools/ps-probe/rea/float32-grid-out/float32-brit-op', 0, 7],
    ['tools/ps-probe/rea/float32-grid-out/float32-nvrt-mask', 0, 6],
    ['tools/ps-probe/rea/float32-grid-out/float32-grdm', 0, 6],
    ['tools/ps-probe/rea/float32-grid-out/float32-nvrt', 0, 6],
    ['tools/ps-probe/rea/float32-grid-out/float32-post', 0, 6],
    ['tools/ps-probe/rea/float32-grid-out/float32-thrs', 0, 6],
    ['tools/ps-probe/rea/float32-grid-out/float32-blnc', 0.5, 9],
    ['tools/ps-probe/rea/float32-grid-out/float32-curv', 1.2, 11],
  ];
  for (const [stem, pctAllow, maxAllow] of truths) {
    const psdPath = path.join(ROOT, stem + '.psd'), pngPath = path.join(ROOT, stem + '.ps.png');
    if (!fs.existsSync(psdPath) || !fs.existsSync(pngPath)) { console.log('  （跳过 ' + stem + '：证据不在）'); continue; }
    const doc = await parsePsdRaster(readRaw(stem + '.psd'), { strictChannels: false, keepNativePlanes: true });
    const nat = compositeFloat32(doc);
    assert.ok(nat.supported, stem + ' 应能原生浮点合成：' + JSON.stringify(nat.reasons));
    const img = floatCompositeRGBA(nat);
    const pb = fs.readFileSync(pngPath);
    const ps = decodePNG(new Uint8Array(pb.buffer.slice(pb.byteOffset, pb.byteOffset + pb.byteLength)), { inflate: x => new Uint8Array(zlib.inflateSync(Buffer.from(x))) });
    assert.equal(img.width, ps.width);
    let gt8 = 0, max = 0;
    for (let i = 0; i < img.width * img.height * 4; i += 4) for (let c = 0; c < 3; c++) {
      const d = Math.abs(img.data[i + c] - ps.rgba[i + c]);
      if (d > max) max = d; if (d > 8) gt8++;
    }
    const pct = gt8 / (img.width * img.height * 3) * 100;
    assert.ok(pct <= pctAllow, `${stem}：>8 占比 ${pct.toFixed(2)}% 应 ≤ ${pctAllow}%`);
    assert.ok(max <= maxAllow, `${stem}：max ${max} 应 ≤ ${maxAllow}`);
  }
}
console.log('float32-compose ✓ 线性光口径全矩阵 + 蒙版/不透明度 + round-3 真值整图回归全部通过');

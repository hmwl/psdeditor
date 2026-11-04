import { fileURLToPath } from 'node:url';




import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { parsePsdRaster } = await import(ROOT + '/core/psd-raster.js');
const { applyEdits } = await import(ROOT + '/core/psd-edit.js');
const { compositeCMYK, cmykCompositeRGBA } = await import(ROOT + '/core/cmyk-compose.js');
const { compositeLab, labCompositeRGBA } = await import(ROOT + '/core/lab-compose.js');
const { compositeFloat32, floatCompositeRGBA } = await import(ROOT + '/core/float-compose.js');
const { labProfile, parseIcc } = await import(ROOT + '/core/icc.js');
const { makeCodec } = await import(ROOT + '/core/color-convert.js');
const { readEmbeddedProfile } = await import(ROOT + '/core/doc-mode.js');

const read = n => {
  const b = fs.readFileSync(path.join(ROOT, 'tools/test/fixtures/color-modes', n));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
};
const edit = (buf, ops) => applyEdits(buf, ops).buffer;
const px = (surf, x = 0, y = 0) => {
  const i = (y * surf.width + x) * 4;
  return [...surf.data.slice(i, i + 4)];
};
const near = (got, want, tol, what) => {
  for (let c = 0; c < 4; c++) assert.ok(Math.abs(got[c] - want[c]) <= tol, `${what}：得到 ${got.join(',')}，PS ${want.join(',')}（容差 ${tol}）`);
};

const CMYK_EDIT = [{ op: 'setLayerProps', index: 2, opacity: 180, blendKey: 'mul ' }];
const LAB_EDIT = [{ op: 'setLayerProps', index: 2, opacity: 180, blendKey: 'scrn' }];


{
  const buf = read('probe-mode-cmyk.psd');
  const codec = makeCodec(parseIcc(readEmbeddedProfile(buf)));
  const plates = [[-30, 20, 0, 10], [15, 0, -25, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [10, -10, 10, 0], [0, 20, -20, 5], [-10, -10, -10, 30]];
  const doc = await parsePsdRaster(edit(buf, [{ op: 'addAdjustmentLayer', kind: 'selectiveColor', values: { method: 0, plates } }]),
    { strictChannels: false, keepNativePlanes: true, codec });
  const out = compositeCMYK(doc);
  assert.ok(out.supported, 'CMYK 可选颜色应走原生路径：' + JSON.stringify(out.reasons));
  near(px(cmykCompositeRGBA(out, codec)), [44, 110, 183, 255], 8, 'CMYK 可选颜色存储值向');
}


{
  const buf = read('probe-mode-cmyk.psd');
  const codec = makeCodec(parseIcc(readEmbeddedProfile(buf)));
  const base = compositeCMYK(await parsePsdRaster(buf, { strictChannels: false, keepNativePlanes: true, codec }));
  const basePx = px(cmykCompositeRGBA(base, codec));
  for (const [kind, values] of [
    ['vibrance', { vibrance: 60 }],
    ['blackWhite', { red: 60, yellow: 40, green: 50, cyan: 40, blue: 30, magenta: 70 }],
    ['exposure', { exposure: 0.5, offset: 0.02, gamma: 1 }],
  ]) {
    const doc = await parsePsdRaster(edit(buf, [{ op: 'addAdjustmentLayer', kind, values }]),
      { strictChannels: false, keepNativePlanes: true, codec });
    const out = compositeCMYK(doc);
    assert.ok(out.supported, `${kind} 应仍能原生合成（忽略该层）：` + JSON.stringify(out.reasons));
    near(px(cmykCompositeRGBA(out, codec)), basePx, 0, `CMYK 忽略 ${kind}`);
  }
}



{
  const buf = read('probe-mode-lab.psd');
  const emb = readEmbeddedProfile(buf);
  const codec = makeCodec(emb ? parseIcc(emb) : labProfile());
  const base = compositeLab(await parsePsdRaster(buf, { strictChannels: false, keepNativePlanes: true, codec }), 200, 200);
  const basePx = px(labCompositeRGBA(base, codec));
  for (const [kind, values] of [
    ['blackWhite', { red: 60, yellow: 40, green: 50, cyan: 40, blue: 30, magenta: 70 }],
    ['channelMixer', { red: { red: 115, green: -15, blue: 10, constant: 3 }, green: { red: 5, green: 100, blue: 0, constant: 0 }, blue: { red: 0, green: 5, blue: 105, constant: 0 } }],
    ['selectiveColor', { method: 0, plates: [[-30, 20, 0, 10], [15, 0, -25, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [10, -10, 10, 0], [0, 20, -20, 5], [-10, -10, -10, 30]] }],
    ['exposure', { exposure: 0.5, offset: 0.02, gamma: 1 }],
  ]) {
    const doc = await parsePsdRaster(edit(buf, [{ op: 'addAdjustmentLayer', kind, values }]),
      { strictChannels: false, keepNativePlanes: true, codec });
    const out = compositeLab(doc, 200, 200);
    assert.ok(out.supported, `Lab 忽略 ${kind} 时仍应原生合成：` + JSON.stringify(out.reasons));
    near(px(labCompositeRGBA(out, codec)), basePx, 0, `Lab 忽略 ${kind}`);
  }
}


{
  const buf = read('probe-mode-lab.psd');
  const emb = readEmbeddedProfile(buf);
  const codec = makeCodec(emb ? parseIcc(emb) : labProfile());
  const doc0 = await parsePsdRaster(buf, { strictChannels: false, keepNativePlanes: true, codec });
  const base = compositeLab(doc0, doc0.width, doc0.height);
  assert.ok(base.supported, 'Lab 基线应能用原生合成');
  const basePx = px(labCompositeRGBA(base, codec));
  const doc = await parsePsdRaster(edit(buf, [{ op: 'addAdjustmentLayer', kind: 'invert' }]),
    { strictChannels: false, keepNativePlanes: true, codec });
  const out = compositeLab(doc, doc.width, doc.height);
  assert.ok(out.supported, 'Lab 反相应走原生路径：' + JSON.stringify(out.reasons));
  near(px(labCompositeRGBA(out, codec)), [142, 120, 30, 255], 4, 'Lab 反相');
  assert.notDeepEqual(px(labCompositeRGBA(out, codec)), basePx, 'Lab 反相必须改变像素');
}


{
  const buf = read('probe-mode-cmyk.psd');
  const codec = makeCodec(parseIcc(readEmbeddedProfile(buf)));
  const doc = await parsePsdRaster(edit(buf, [{ op: 'addAdjustmentLayer', kind: 'threshold', values: { level: 128 } }]),
    { strictChannels: false, keepNativePlanes: true, codec });
  const out = compositeCMYK(doc);
  assert.ok(out.supported, 'CMYK 阈值应走原生路径：' + JSON.stringify(out.reasons));

  near(px(cmykCompositeRGBA(out, codec)), [34, 24, 21, 255], 1, 'CMYK 阈值：暗色 → 纯 K');

  const doc2 = await parsePsdRaster(edit(buf, [{ op: 'addAdjustmentLayer', kind: 'threshold', values: { level: 100 } }]),
    { strictChannels: false, keepNativePlanes: true, codec });
  const out2 = compositeCMYK(doc2);
  near(px(cmykCompositeRGBA(out2, codec)), [255, 255, 255, 255], 1, 'CMYK 阈值：亮色 → 无墨');
}


{
  const buf = read('probe-mode-cmyk.psd');
  const codec = makeCodec(parseIcc(readEmbeddedProfile(buf)));
  const doc = await parsePsdRaster(edit(buf, [{ op: 'addAdjustmentLayer', kind: 'hueSaturation',
    values: { hue: 30, saturation: -25, lightness: 10 } }]),
    { strictChannels: false, keepNativePlanes: true, codec });
  const out = compositeCMYK(doc);
  assert.ok(out.supported, 'CMYK 色相/饱和度应走原生路径：' + JSON.stringify(out.reasons));
  near(px(cmykCompositeRGBA(out, codec)), [126, 101, 160, 255], 2, 'CMYK 色相/饱和度存储值向');
}


{
  const buf = read('probe-mode-cmyk.psd');
  const codec = makeCodec(parseIcc(readEmbeddedProfile(buf)));
  const doc = await parsePsdRaster(edit(buf, [{ op: 'addAdjustmentLayer', kind: 'brightnessContrast', values: { brightness: 20, contrast: 30 } }]),
    { strictChannels: false, keepNativePlanes: true, codec });
  const out = compositeCMYK(doc);
  assert.ok(out.supported, 'CMYK 亮度对比度应走原生路径：' + JSON.stringify(out.reasons));
  near(px(cmykCompositeRGBA(out, codec)), [6, 124, 194, 255], 8, 'CMYK 亮度对比度存储值向');
}


{
  const buf = read('probe-mode-cmyk.psd');
  const codec = makeCodec(parseIcc(readEmbeddedProfile(buf)));
  const doc = await parsePsdRaster(edit(buf, [{ op: 'addAdjustmentLayer', kind: 'levels',
    values: { shadowInput: 16, highlightInput: 240, gamma: 1.2, shadowOutput: 8, highlightOutput: 250 } }]),
    { strictChannels: false, keepNativePlanes: true, codec });
  const out = compositeCMYK(doc);
  assert.ok(out.supported, 'CMYK 色阶应走原生路径：' + JSON.stringify(out.reasons));


  near(px(cmykCompositeRGBA(out, codec)), [44, 123, 190, 255], 4, 'CMYK 色阶存储值向');
}


{
  const b8 = read('probe-mode-cmyk.psd');
  const { convertDocument } = await import(ROOT + '/core/doc-mode.js');
  const b16 = Buffer.from(convertDocument(b8, { depth: 16 }).buffer);
  const codec = makeCodec(parseIcc(readEmbeddedProfile(b16.buffer.slice(b16.byteOffset, b16.byteOffset + b16.length))));
  const pts = [[0, 0], [64, 48], [128, 140], [192, 216], [255, 255]];
  const doc = await parsePsdRaster(edit(b16.buffer.slice(b16.byteOffset, b16.byteOffset + b16.length), [{ op: 'addAdjustmentLayer', kind: 'curves', values: { points: pts } }]),
    { strictChannels: false, keepNativePlanes: true, codec });
  assert.equal(doc.depth, 16);
  const out = compositeCMYK(doc);
  assert.ok(out.supported, '16 位 CMYK 曲线应走原生路径：' + JSON.stringify(out.reasons));
  near(px(cmykCompositeRGBA(out, codec)), [0, 116, 190, 255], 1, '16 位 CMYK 曲线');
}




{
  const buf = read('probe-mode-cmyk.psd');
  const codec = makeCodec(parseIcc(readEmbeddedProfile(buf)));
  const pts = [[0, 0], [64, 48], [128, 140], [192, 216], [255, 255]];
  const doc = await parsePsdRaster(edit(buf, [{ op: 'addAdjustmentLayer', kind: 'curves', values: { points: pts } }]),
    { strictChannels: false, keepNativePlanes: true, codec });
  const out = compositeCMYK(doc);
  assert.ok(out.supported, 'CMYK 曲线应走原生路径：' + JSON.stringify(out.reasons));
  near(px(cmykCompositeRGBA(out, codec)), [0, 116, 190, 255], 0, 'CMYK 曲线存储值向');
}


{
  const buf = read('probe-mode-cmyk.psd');
  const codec = makeCodec(parseIcc(readEmbeddedProfile(buf)));
  const doc = await parsePsdRaster(buf, { strictChannels: false, keepNativePlanes: true, codec });
  const native = compositeCMYK(doc);
  assert.ok(native.supported, 'base-cmyk 应能用原生 CMYK 合成');
  near(px(cmykCompositeRGBA(native, codec)), [40, 113, 185, 255], 0, 'base-cmyk (0,0)');
  const doc2 = await parsePsdRaster(edit(buf, CMYK_EDIT), { strictChannels: false, keepNativePlanes: true, codec });
  const n2 = compositeCMYK(doc2);
  assert.ok(n2.supported, 'cmyk-edit 应能用原生 CMYK 合成');
  near(px(cmykCompositeRGBA(n2, codec)), [99, 67, 65, 255], 1, 'cmyk-edit 不透明度/正片叠底 (0,0)');

  const CMYK_MIX = [{ op: 'addAdjustmentLayer', kind: 'channelMixer', values: {
    red: { red: 115, green: -15, blue: 10, constant: 3 },
    green: { red: 5, green: 100, blue: 0, constant: 0 },
    blue: { red: 0, green: 5, blue: 105, constant: 0 } } }];
  const doc3 = await parsePsdRaster(edit(buf, CMYK_MIX), { strictChannels: false, keepNativePlanes: true, codec });
  const n3 = compositeCMYK(doc3);
  assert.ok(n3.supported, 'cmyk 通道混合器应能用原生 CMYK 合成');
  near(px(cmykCompositeRGBA(n3, codec), 100, 100), [0, 104, 178, 255], 1, 'cmyk 通道混合器 (100,100)');

  const doc4 = await parsePsdRaster(edit(buf, [...CMYK_MIX, { op: 'setLayerProps', index: 3, opacity: 180 }]), { strictChannels: false, keepNativePlanes: true, codec });
  const n4 = compositeCMYK(doc4);
  assert.ok(n4.supported, '调整层不透明度应走原生 CMYK 合成：' + JSON.stringify(n4.reasons));
  const nb = compositeCMYK({ ...doc3, layers: doc3.layers.filter(l => !l.adjustment) });
  const idx = 100 * doc3.width + 100;
  for (let c = 0; c < 4; c++) {
    const want = Math.round(nb.planes[c][idx] + (n3.planes[c][idx] - nb.planes[c][idx]) * 180 / 255);
    assert.ok(Math.abs(n4.planes[c][idx] - want) <= 1, `不透明度存储值混合通道${c}：${n4.planes[c][idx]} vs ${want}`);
  }
}


{
  const codec = makeCodec(labProfile());
  const buf = read('probe-mode-lab.psd');
  const doc = await parsePsdRaster(buf, { strictChannels: false, keepNativePlanes: true, codec });
  const native = compositeLab(doc);
  assert.ok(native.supported, 'base-lab 应能用原生 Lab 合成');
  near(px(labCompositeRGBA(native)), [31, 120, 201, 255], 0, 'base-lab (0,0)');
  const doc2 = await parsePsdRaster(edit(buf, LAB_EDIT), { strictChannels: false, keepNativePlanes: true, codec });
  const n2 = compositeLab(doc2);
  assert.ok(n2.supported, 'lab-edit 应能用原生 Lab 合成');
  near(px(labCompositeRGBA(n2)), [223, 136, 145, 255], 3, 'lab-edit 不透明度/滤色 (0,0)');
}


{
  const W = 2;
  const layer = { bounds: { left: 0, top: 0, right: W, bottom: 1 }, width: W, height: 1, opacity: 255, blendMode: 'norm',
    nativePlanes: { 0: Uint8Array.from([64, 64]), 1: Uint8Array.from([128, 128]), 2: Uint8Array.from([128, 128]), [-1]: Uint8Array.from([255, 255]) } };
  const adj = { width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, opacity: 128, blendMode: 'norm',
    mask: { width: 2, height: 1, left: 0, top: 0, defaultColor: 0, flags: 0, disabled: false, invert: false, relative: false },
    nativePlanes: { [-2]: Uint8Array.from([255, 0]) },
    adjustment: { key: 'nvrt', params: {} } };
  const out = compositeLab({ width: W, height: 1, depth: 8, mode: 9, layers: [layer, adj] });
  assert.ok(out.supported, JSON.stringify(out.reasons));
  assert.ok(Math.abs(out.planes[0][0] - 0.5) < 0.01, `蒙版内应按 mask×opacity 混合：${out.planes[0][0]}`);
  assert.ok(Math.abs(out.planes[0][1] - 64 / 255) < 0.001, `蒙版外必须保持原值：${out.planes[0][1]}`);
}


{
  const W = 2;
  const bg = { bounds: { left: 0, top: 0, right: W, bottom: 1 }, width: W, height: 1, opacity: 255, blendMode: 'norm',
    nativePlanes: { 0: Uint8Array.from([64, 64]), 1: Uint8Array.from([128, 128]), 2: Uint8Array.from([128, 128]), [-1]: Uint8Array.from([255, 255]) } };
  const base = { bounds: { left: 0, top: 0, right: W, bottom: 1 }, width: W, height: 1, opacity: 255, blendMode: 'norm',
    nativePlanes: { 0: Uint8Array.from([128, 128]), 1: Uint8Array.from([128, 128]), 2: Uint8Array.from([128, 128]), [-1]: Uint8Array.from([255, 0]) } };
  const adj = { width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, opacity: 255, blendMode: 'norm', clipping: true,
    adjustment: { key: 'nvrt', params: {} } };
  const out = compositeLab({ width: W, height: 1, depth: 8, mode: 9, layers: [bg, base, adj] });
  assert.ok(out.supported, '剪贴调整层应走原生 Lab 合成：' + JSON.stringify(out.reasons));
  assert.ok(Math.abs(out.planes[0][0] - 0.5) < 0.01, `基底覆盖区内应反相：${out.planes[0][0]}`);
  assert.ok(Math.abs(out.planes[0][1] - 64 / 255) < 0.001, `基底覆盖区外必须保持下层原值：${out.planes[0][1]}`);
  const lone = compositeLab({ width: W, height: 1, depth: 8, mode: 9, layers: [adj] });
  assert.equal(lone.supported, false, '没有可裁剪基底时必须拒绝剪贴调整层');
}


{
  const W = 2;
  const base = { bounds: { left: 0, top: 0, right: W, bottom: 1 }, width: W, height: 1, opacity: 255, blendMode: 'norm',
    nativePlanes: { 0: Uint8Array.from([128, 128]), 1: Uint8Array.from([128, 128]), 2: Uint8Array.from([128, 128]), [-1]: Uint8Array.from([255, 255]) } };
  const pts = (o) => [{ input: 0, output: 0 }, { input: 128, output: o }, { input: 255, output: 255 }];
  const adj = { width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, opacity: 255, blendMode: 'norm',
    adjustment: { key: 'curv', params: { extra: [{ channelId: 1, points: pts(200) }, { channelId: 2, points: pts(64) }, { channelId: 3, points: pts(192) }] } } };
  const out = compositeLab({ width: W, height: 1, depth: 8, mode: 9, layers: [base, adj] });
  assert.ok(out.supported, 'Lab 曲线应走原生合成：' + JSON.stringify(out.reasons));
  assert.ok(Math.abs(out.planes[0][0] - 200 / 255) < 0.002, `L 曲线：${out.planes[0][0]}`);
  assert.ok(Math.abs(out.planes[1][0] - (64 - 128) / 127) < 0.002, `a 曲线：${out.planes[1][0]}`);
  assert.ok(Math.abs(out.planes[2][0] - (192 - 128) / 127) < 0.002, `b 曲线：${out.planes[2][0]}`);
  const compOnly = { ...adj, adjustment: { key: 'curv', params: { extra: [{ channelId: 0, points: pts(200) }] } } };
  const noop = compositeLab({ width: W, height: 1, depth: 8, mode: 9, layers: [base, compOnly] });
  assert.ok(noop.supported, 'Lab 复合曲线仍应接受（渲成恒等）');
  assert.ok(Math.abs(noop.planes[0][0] - 128 / 255) < 1e-6 && Math.abs(noop.planes[1][0]) < 1e-6, 'Lab 复合曲线必须被忽略');
}


{
  const W = 2;
  const base = { bounds: { left: 0, top: 0, right: W, bottom: 1 }, width: W, height: 1, opacity: 255, blendMode: 'norm',
    nativePlanes: { 0: Uint8Array.from([128, 128]), 1: Uint8Array.from([153, 153]), 2: Uint8Array.from([115, 115]), [-1]: Uint8Array.from([255, 255]) } };
  const adj = { width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, opacity: 255, blendMode: 'norm',
    adjustment: { key: 'hue2', params: { master: [0, -50, 30] } } };
  const out = compositeLab({ width: W, height: 1, depth: 8, mode: 9, layers: [base, adj] });
  assert.ok(out.supported, 'Lab 饱和/明度应走原生合成：' + JSON.stringify(out.reasons));
  assert.ok(Math.abs(out.planes[0][0] - (128 / 255 + 0.3 * (1 - 128 / 255))) < 0.002, `明度向白混合：${out.planes[0][0]}`);
  assert.ok(Math.abs(out.planes[1][0] - (153 - 128) / 127 * 0.5) < 0.002, `饱和度×0.5：${out.planes[1][0]}`);
  const hue = { ...adj, adjustment: { key: 'hue2', params: { master: [30, 0, 0] } } };
  assert.ok(compositeLab({ width: W, height: 1, depth: 8, mode: 9, layers: [base, hue] }).supported,
    'Lab 色相滑移应走原生合成');
}




{
  const hue2Out = (a, b, hue) => {
    const base = { bounds: { left: 0, top: 0, right: 1, bottom: 1 }, width: 1, height: 1, opacity: 255, blendMode: 'norm',
      nativePlanes: { 0: Uint8Array.from([128]), 1: Uint8Array.from([a]), 2: Uint8Array.from([b]), [-1]: Uint8Array.from([255]) } };
    const adj = { width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, opacity: 255, blendMode: 'norm',
      adjustment: { key: 'hue2', params: { master: [hue, 0, 0] } } };
    const out = compositeLab({ width: 1, height: 1, depth: 8, mode: 9, layers: [base, adj] });
    assert.ok(out.supported, 'Lab 色相滑移应走原生合成：' + JSON.stringify(out.reasons));
    return [Math.round(out.planes[1][0] * 127) + 128, Math.round(out.planes[2][0] * 127) + 128];
  };
  const near = (got, want, note) => assert.ok(Math.abs(got[0] - want[0]) <= 1 && Math.abs(got[1] - want[1]) <= 1,
    `${note}: ${got} vs PS ${want}`);

  assert.deepEqual(hue2Out(208, 128, 30), [208, 180], '(80,0)→(80,52)');
  assert.deepEqual(hue2Out(128, 208, 30), [76, 208], '(0,80)→(−52,80)');
  assert.deepEqual(hue2Out(248, 128, 30), [248, 207], '(120,0)→(120,79)');
  assert.deepEqual(hue2Out(185, 185, 30), [147, 185], '(57,57)→(19,57)');
  assert.deepEqual(hue2Out(208, 128, 60), [181, 208], '(80,0)→(53,80)');
  assert.deepEqual(hue2Out(128, 208, 60), [48, 181], '(0,80)→(−80,53)');

  near(hue2Out(197, 168, 30), [181, 197], '跨角 (69,40)→(53,69)');
  near(hue2Out(71, 185, 30), [71, 148], '角点 (−57,57)→(−57,20)');
  near(hue2Out(185, 71, 30), [185, 108], '角点 (57,−57)→(57,−20)');

  assert.deepEqual(hue2Out(128, 128, 30), [128, 128], '灰色不动');

  const colorize = { width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, opacity: 255, blendMode: 'norm',
    adjustment: { key: 'hue2', params: { master: [0, 0, 0], enable: true } } };
  assert.equal(compositeLab({ width: 1, height: 1, depth: 8, mode: 9,
    layers: [{ bounds: { left: 0, top: 0, right: 1, bottom: 1 }, width: 1, height: 1, opacity: 255, blendMode: 'norm',
      nativePlanes: { 0: Uint8Array.from([128]), 1: Uint8Array.from([153]), 2: Uint8Array.from([115]), [-1]: Uint8Array.from([255]) } }, colorize] }).supported,
    false, 'Lab 着色必须拒绝');
  const banded = { width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, opacity: 255, blendMode: 'norm',
    adjustment: { key: 'hue2', params: { master: [0, 0, 0], ranges: [{ range: [315, 345, 15, 45], settings: [60, 0, 0] }] } } };
  assert.equal(compositeLab({ width: 1, height: 1, depth: 8, mode: 9,
    layers: [{ bounds: { left: 0, top: 0, right: 1, bottom: 1 }, width: 1, height: 1, opacity: 255, blendMode: 'norm',
      nativePlanes: { 0: Uint8Array.from([128]), 1: Uint8Array.from([153]), 2: Uint8Array.from([115]), [-1]: Uint8Array.from([255]) } }, banded] }).supported,
    false, 'Lab 分段色域必须拒绝');
}


{
  const W = 2;
  const base = { bounds: { left: 0, top: 0, right: W, bottom: 1 }, width: W, height: 1, opacity: 255, blendMode: 'norm',
    nativePlanes: { 0: Uint8Array.from([128, 64]), 1: Uint8Array.from([160, 96]), 2: Uint8Array.from([100, 200]), [-1]: Uint8Array.from([255, 255]) } };
  const post = { width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, opacity: 255, blendMode: 'norm',
    adjustment: { key: 'post', params: { levels: 5 } } };
  const out = compositeLab({ width: W, height: 1, depth: 8, mode: 9, layers: [base, post] });
  assert.ok(out.supported, 'Lab 色调分离应走原生合成');
  const lv = v => Math.floor(Math.round(v / 255 * 4) / 4 * 255);
  assert.equal(Math.round(out.planes[0][0] * 255), lv(128), '色调分离 L');
  assert.equal(Math.round(out.planes[1][0] * 127 + 128), lv(160), '色调分离 a');
  const lev = { ...post, adjustment: { key: 'levl', params: { shadowInput: 16, highlightInput: 240, gamma: 1.2, shadowOutput: 8, highlightOutput: 250 } } };
  const noop = compositeLab({ width: W, height: 1, depth: 8, mode: 9, layers: [base, lev] });
  assert.ok(noop.supported, 'Lab 色阶应被接受（渲成恒等）');
  assert.equal(Math.round(noop.planes[0][0] * 255), 128, 'Lab 色阶必须被忽略');
}


{
  const W = 2;
  const base = { bounds: { left: 0, top: 0, right: W, bottom: 1 }, width: W, height: 1, opacity: 255, blendMode: 'norm',
    nativePlanes: { 0: Uint8Array.from([128, 64]), 1: Uint8Array.from([160, 96]), 2: Uint8Array.from([100, 200]), [-1]: Uint8Array.from([255, 255]) } };
  const thr = { width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, opacity: 255, blendMode: 'norm',
    adjustment: { key: 'thrs', params: { level: 128 } } };
  const out = compositeLab({ width: W, height: 1, depth: 8, mode: 9, layers: [base, thr] });
  assert.ok(out.supported, 'Lab 阈值应走原生合成：' + JSON.stringify(out.reasons));
  assert.equal(Math.round(out.planes[0][0] * 255), 255, 'L≥阈值 → 白');
  assert.equal(out.planes[1][0], 0, '白必须清零 a');
  assert.equal(out.planes[2][0], 0, '白必须清零 b');
  assert.equal(out.planes[0][1], 0, 'L<阈值 → 黑');
}


{
  const { buildTransform } = await import(ROOT + '/core/color-convert.js');
  const { sRGBProfile } = await import(ROOT + '/core/icc.js');
  const xf = buildTransform(sRGBProfile(), labProfile(), { intent: 0, bpc: true });
  const stop0 = [0, 40, 140], stop1 = [120, 0, 60], b = [0, 0, 0], b1 = [0, 0, 0];
  xf.eval(stop0.map(v => v / 255), b);
  xf.eval(stop1.map(v => v / 255), b1);
  const W = 2;
  const base = { bounds: { left: 0, top: 0, right: W, bottom: 1 }, width: W, height: 1, opacity: 255, blendMode: 'norm',
    nativePlanes: { 0: Uint8Array.from([0, 255]), 1: Uint8Array.from([200, 100]), 2: Uint8Array.from([80, 180]), [-1]: Uint8Array.from([255, 255]) } };
  const adj = { width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, opacity: 255, blendMode: 'norm',
    adjustment: { key: 'grdm', params: { colorStops: [
      { location: 0, color: stop0.map(v => v * 257), midpoint: 50 },
      { location: 4096, color: [120, 0, 60].map(v => v * 257), midpoint: 50 }], reverse: false, method: 'Gcls' } } };
  const out = compositeLab({ width: W, height: 1, depth: 8, mode: 9, layers: [base, adj] });
  assert.ok(out.supported, 'Lab 渐变映射应走原生合成：' + JSON.stringify(out.reasons));
  assert.ok(Math.abs(out.planes[0][0] - b[0]) < 0.004, `t=0 → 首个色标 L：${out.planes[0][0]} vs ${b[0]}`);
  assert.ok(Math.abs(out.planes[1][0] - (b[1] * 255 - 128) / 127) < 0.01, 't=0 → 首个色标 a');
  assert.ok(Math.abs(out.planes[0][1] - b1[0]) < 0.01, `t=1 → 末色标 L：${out.planes[0][1]} vs ${b1[0]}`);
}


{
  const W = 2;
  const base = { bounds: { left: 0, top: 0, right: W, bottom: 1 }, width: W, height: 1, opacity: 255, blendMode: 'norm',
    nativePlanes: { 0: Uint8Array.from([128, 128]), 1: Uint8Array.from([128, 128]), 2: Uint8Array.from([128, 128]), [-1]: Uint8Array.from([255, 255]) } };
  const end = { group: { type: 3 }, width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 } };
  const adj = { width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, opacity: 255, blendMode: 'norm', adjustment: { key: 'nvrt', params: {} } };
  const head = { group: { type: 1, blendKey: 'pass' }, width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, blendMode: 'pass', opacity: 255 };
  const out = compositeLab({ width: W, height: 1, depth: 8, mode: 9, layers: [base, end, adj, head] });
  assert.ok(out.supported, '直通组应扁平化：' + JSON.stringify(out.reasons));
  assert.ok(Math.abs(out.planes[0][0] - 0.5) < 0.01, `组内反相作用于下方：${out.planes[0][0]}`);
  const iso = { ...head, group: { type: 1, blendKey: 'hue ' }, blendMode: 'hue ' };
  assert.equal(compositeLab({ width: W, height: 1, depth: 8, mode: 9, layers: [base, end, adj, iso] }).supported, false,
    '未验证的隔离组混合模式必须拒绝');
}


{
  const W = 2;
  const base = { bounds: { left: 0, top: 0, right: W, bottom: 1 }, width: W, height: 1, opacity: 255, blendMode: 'norm',
    nativePlanes: { 0: Uint8Array.from([128, 128]), 1: Uint8Array.from([128, 128]), 2: Uint8Array.from([128, 128]), [-1]: Uint8Array.from([255, 255]) } };
  const end = { group: { type: 3 }, width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 } };
  const adj = { width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, opacity: 255, blendMode: 'norm', adjustment: { key: 'nvrt', params: {} } };
  const head = { group: { type: 1, blendKey: 'pass' }, width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, blendMode: 'pass', opacity: 255,
    mask: { left: 0, top: 0, width: W, height: 1, defaultColor: 0, invert: false, disabled: false },
    nativePlanes: { [-2]: Uint8Array.from([255, 0]) } };
  const out = compositeLab({ width: W, height: 1, depth: 8, mode: 9, layers: [base, end, adj, head] });
  assert.ok(out.supported, '带组蒙版的直通组应原生合成：' + JSON.stringify(out.reasons));
  assert.ok(Math.abs(out.planes[0][0] - 0.5) < 0.01, `组蒙版内应反相：${out.planes[0][0]}`);
  assert.ok(Math.abs(out.planes[0][1] - 128 / 255) < 0.001, `组蒙版外必须保持原值：${out.planes[0][1]}`);
}


{
  const W = 2;
  const base = { bounds: { left: 0, top: 0, right: W, bottom: 1 }, width: W, height: 1, opacity: 255, blendMode: 'norm',
    nativePlanes: { 0: Uint8Array.from([128, 64]), 1: Uint8Array.from([160, 96]), 2: Uint8Array.from([100, 160]), [-1]: Uint8Array.from([255, 255]) } };
  const adj = { width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, opacity: 255, blendMode: 'mul ',
    adjustment: { key: 'nvrt', params: {} } };
  const out = compositeLab({ width: W, height: 1, depth: 8, mode: 9, layers: [base, adj] });
  assert.ok(out.supported, JSON.stringify(out.reasons));
  const L = 128 / 255, A = (160 - 128) / 127, B = (100 - 128) / 127;
  assert.ok(Math.abs(out.planes[0][0] - L * (1 - L)) < 0.01, `L 乘法：${out.planes[0][0]}`);
  assert.ok(Math.abs(out.planes[1][0] - A * Math.abs(A)) < 0.01, `a = 底色×|调整|：${out.planes[1][0]}`);
  assert.ok(Math.abs(out.planes[2][0] - B * Math.abs(B)) < 0.01, `b = 底色×|调整|：${out.planes[2][0]}`);
}


{
  const buf = read('probe-32bit.psd');
  const doc = await parsePsdRaster(buf, { strictChannels: false, keepNativePlanes: true });
  const native = compositeFloat32(doc);
  assert.ok(native.supported, 'base-32bit 应能用原生浮点合成');
  near(px(floatCompositeRGBA(native)), [96, 160, 234, 255], 0, 'base-32bit (0,0)');
  const doc2 = await parsePsdRaster(edit(buf, [{ op: 'setLayerProps', index: 2, opacity: 180, blendKey: 'mul ' }]), { strictChannels: false, keepNativePlanes: true });
  const n2 = compositeFloat32(doc2);
  assert.ok(n2.supported, 'deep32-edit 应能用原生浮点合成');
  near(px(floatCompositeRGBA(n2)), [117, 175, 151, 255], 0, 'deep32-edit 不透明度/正片叠底 (0,0)');
}



{
  const buf32 = read('probe-32bit.psd');
  for (const kind of ['invert', 'posterize', 'threshold', 'gradientMap', 'vibrance']) {
    assert.throws(() => edit(buf32, [{ op: 'addAdjustmentLayer', kind }]), /不支持/,
      `32 位文档必须拒绝 ${kind} 调整层（PS 同样不支持）`);
  }
  const okBuf = edit(buf32, [{ op: 'addAdjustmentLayer', kind: 'levels', values: { gamma: 1.5 } }]);
  const d32 = await parsePsdRaster(okBuf, { strictChannels: false, keepNativePlanes: true });
  assert.ok(d32.layers.some(l => l.adjustment), '32 位文档允许新建色阶调整层（PS 支持）');
}


{
  const buf = read('probe-16bit.psd');
  const doc = await parsePsdRaster(buf, { strictChannels: false, keepNativePlanes: true });
  assert.equal(compositeLab(doc).supported, false, '16 位 RGB 不应被 Lab 合成器接受');
  assert.equal(compositeFloat32(doc).supported, false, '16 位 RGB 不应被 32 位合成器接受');
}




{
  const buf32 = read('probe-32bit.psd');
  const grouped = edit(buf32, [{ op: 'groupLayers', indices: [1, 2], name: 'g' }]);
  const head = 4;
  for (const key of ['scrn', 'over', 'sLit', 'hLit', 'lLit', 'hMix', 'idiv', 'lbrn', 'div ', 'smud', 'vLit', 'pLit']) {
    assert.throws(() => edit(grouped, [{ op: 'setLayerProps', index: head, blendKey: key }]),
      /32 位文档里把图层设为混合模式/, `32 位组头必须拒绝 ${key}`);
  }
  for (const key of ['mul ', 'dark', 'diff', 'lddg']) {
    const ok = edit(grouped, [{ op: 'setLayerProps', index: head, blendKey: key }]);
    assert.ok(ok.byteLength > 0, `32 位组头仍允许 ${key}`);
  }

  const plain = read('probe-32bit.psd');
  assert.throws(() => edit(plain, [{ op: 'setLayerProps', index: 2, blendKey: 'scrn' }]),
    /32 位文档里把图层设为混合模式/, '32 位普通图层必须拒绝 scrn');
  const okPlain = edit(plain, [{ op: 'setLayerProps', index: 2, blendKey: 'mul ' }]);
  assert.ok(okPlain.byteLength > 0, '32 位普通图层仍允许 mul');
}


{
  const { blendKeysForMode, blendKeysForLayer } = await import(ROOT + '/core/blend-availability.js');
  const all = ['norm', 'dark', 'mul ', 'scrn', 'div ', 'smud', 'idiv', 'fsub', 'fdiv'];
  assert.deepEqual(blendKeysForMode(all, 9), ['norm', 'mul ', 'scrn'], 'Lab 文档隐藏 PS 禁用的混合模式');
  assert.deepEqual(blendKeysForMode(all, 3), all, 'RGB 文档保留全部混合模式');
  assert.deepEqual(blendKeysForLayer(['scrn', 'mul ', 'norm'], { mode: 3, depth: 32, isGroup: true }),
    ['mul ', 'norm'], '32 位组头隐藏会让 PS 拒开的混合模式');
  assert.deepEqual(blendKeysForLayer(['scrn', 'mul '], { mode: 3, depth: 32, isGroup: false }),
    ['mul '], '32 位普通图层同样受限（2026-11-03：普通层 scrn 文件 PS 拒开、AM 设置报程序错误）');
}



{
  const bufLab = read('probe-lab-ramps.psd');
  for (const key of ['dark', 'lite', 'diff', 'div ', 'smud', 'idiv', 'fsub', 'fdiv']) {
    assert.throws(() => edit(bufLab, [{ op: 'setLayerProps', index: 0, blendKey: key }]),
      /Lab 文档里 PS 禁用了混合模式/, `Lab 文档必须拒绝 ${key} 混合`);
  }
  const ok = edit(bufLab, [{ op: 'setLayerProps', index: 0, blendKey: 'mul ' }]);
  assert.ok(ok.byteLength > 0, 'Lab 文档仍允许正片叠底');
}

console.log('✓ CMYK / Lab / 32 位原生合成与 PS 实测一致（含编辑后的不透明度与混合）');

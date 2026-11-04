import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parsePsdFull } from '../../core/psd-parse.js';
import { parseAdditionalBlock, writeAdditionalBlock } from '../../core/psd-additional.js';
import { legacyEffectsToModern } from '../../core/legacy-fx.js';
import { parsePsdRaster } from '../../core/psd-raster.js';

const CORPUS = new URL('../../corpus/real/', import.meta.url);
const pick = (effects, key) => effects?.[key] || (key === 'DrSh' ? effects?.dropShadowMulti?.[0] : key === 'IrSh' ? effects?.innerShadowMulti?.[0] : null);

const cases = [
  ['geo-ds-a90.psd', 'DrSh', true],
  ['fx-dropShadow.psd', 'DrSh', true],
  ['fx-outerGlow.psd', 'OrGl', false],
  ['fx-innerGlow.psd', 'IrGl', false],
  ['fx-innerShadow.psd', 'IrSh', true],
  ['fx-colorOverlay.psd', 'SoFi', false],
];
let checked = 0;
for (const [file, key, hasGeometry] of cases) {
  const p = new URL(file, CORPUS);
  if (!fs.existsSync(p)) continue;
  const buf = fs.readFileSync(p);
  const doc = parsePsdFull(buf);
  const layer = doc.layers.find(l => l.effects && (l.blocks || []).some(b => b.key === 'lrFX'));
  assert.ok(layer, `${file}: effect layer`);
  const lb = layer.blocks.find(b => b.key === 'lrFX');
  const legacy = parseAdditionalBlock('lrFX', new Uint8Array(buf.buffer, buf.byteOffset + lb.dataOffset, lb.dataLength));
  const conv = legacyEffectsToModern(legacy);
  const modern = pick(layer.effects, key);
  assert.ok(conv?.[key], `${file}: converted ${key}`);
  assert.ok(modern, `${file}: modern ${key}`);
  assert.equal(conv[key].Opct.value, modern.Opct.value, `${file}: opacity`);
  assert.equal(conv[key]['Md  '].value, modern['Md  '].value, `${file}: blend mode`);
  for (const ch of ['Rd  ', 'Grn ', 'Bl  ']) assert.ok(Math.abs(conv[key]['Clr '][ch] - modern['Clr '][ch]) <= 1, `${file}: color ${ch}`);
  if (hasGeometry) {
    assert.equal(conv[key].blur.value, modern.blur.value, `${file}: blur`);
    assert.equal(conv[key].lagl.value, modern.lagl.value, `${file}: angle`);
    assert.equal(conv[key].Dstn.value, modern.Dstn.value, `${file}: distance`);
  }
  checked++;



  if (file === 'geo-ds-a90.psd') {
    const lfx2 = layer.blocks.find(b => b.key === 'lfx2');
    assert.ok(lfx2, 'lfx2 block');
    const from = lfx2.sigOffset, to = lfx2.blockEnd, cut = to - from;
    const out = new Uint8Array(buf.length - cut);
    out.set(buf.subarray(0, from), 0); out.set(buf.subarray(to), from);
    const dv = new DataView(out.buffer);
    dv.setUint32(layer.extraLenOffset, dv.getUint32(layer.extraLenOffset) - cut);
    dv.setUint32(doc.sections.layerInfoLenOffset, dv.getUint32(doc.sections.layerInfoLenOffset) - cut);
    dv.setUint32(doc.sections.lmiLenOffset, dv.getUint32(doc.sections.lmiLenOffset) - cut);
    const legacyDoc = parsePsdFull(out.buffer);
    const fallback = legacyDoc.layers.find(l => l.effects && l.effects.DrSh);
    assert.ok(fallback?.effects?.DrSh, 'legacy-only file falls back to lrFX');
    assert.equal(fallback.effects.DrSh.Opct.value, conv.DrSh.Opct.value);
    assert.equal(fallback.effects.DrSh.Dstn.value, conv.DrSh.Dstn.value);
    assert.equal(fallback.effects.DrSh.blur.value, conv.DrSh.blur.value);


    const raster = await parsePsdRaster(out.buffer, { strictChannels: false });
    const fx = raster.layers.find(l => l.effects && l.effects.DrSh);
    assert.ok(fx, 'psd-raster reaches the converted lrFX descriptor');
    assert.equal(fx.effects.DrSh.Opct.value, conv.DrSh.Opct.value);
    assert.equal(fx.effects.DrSh.Dstn.value, conv.DrSh.Dstn.value);
  }
}
if (checked) console.log(`✓ 旧版 lrFX → lfx2：${checked} 个真实 PS 样本字段一致，且无 lfx2 时回退生效`);
else console.log('✓ 旧版 lrFX 转换（无真实样本，跳过）');





const bevelCases = [
  ['legacy-bevel-in20.psd', { bvlS: 'InrB', bvlD: 'In  ', lagl: 120, blur: 20, hglO: 100, sdwO: 100, uglg: false, hglC: [255, 0, 0], sdwC: [0, 0, 255] }],
  ['legacy-bevel-em20.psd', { bvlS: 'Embs', bvlD: 'In  ', lagl: 120, blur: 20, hglO: 100, sdwO: 100, uglg: false, hglC: [255, 0, 0], sdwC: [0, 0, 255] }],
  ['legacy-bevel-fx.psd', { bvlS: 'OtrB', bvlD: 'In  ', lagl: 90, blur: 7, hglO: 75, sdwO: 75, uglg: true, hglC: [255, 255, 255], sdwC: [0, 0, 0] }],
];
let bevels = 0;
for (const [file, want] of bevelCases) {
  const p = new URL(file, CORPUS);
  if (!fs.existsSync(p)) continue;
  const buf = fs.readFileSync(p);
  const doc = parsePsdFull(buf);
  const layer = doc.layers.find(l => (l.blocks || []).some(b => b.key === 'lrFX') && !(l.blocks || []).some(b => b.key === 'lfx2'));
  assert.ok(layer, `${file}: legacy-only layer`);
  const lb = layer.blocks.find(b => b.key === 'lrFX');
  const raw = new Uint8Array(buf.buffer, buf.byteOffset + lb.dataOffset, lb.dataLength);
  const legacy = parseAdditionalBlock('lrFX', raw);
  const bv = (legacy.effects || []).find(e => e.type === 'bevl')?.data;
  assert.ok(bv, `${file}: bevl block`);

  assert.deepEqual(new Uint8Array(writeAdditionalBlock('lrFX', legacy, { psb: false })), raw, `${file}: lrFX 字节往返`);
  const fx = layer.effects?.ebbl;
  assert.ok(fx, `${file}: parsePsdFull 从 lrFX 得到 ebbl`);
  const val = v => v && typeof v === 'object' ? v.value : v;
  assert.equal(fx.bvlS.value, want.bvlS, `${file}: 样式`);
  assert.equal(fx.bvlD.value, want.bvlD, `${file}: 方向`);
  assert.equal(fx.bvlT.value, 'SfBL', `${file}: 旧格式没有技术 → 平滑`);
  assert.equal(val(fx.lagl), want.lagl, `${file}: 角度`);
  assert.equal(val(fx.blur), want.blur, `${file}: 大小（浮雕 ×2）`);
  assert.equal(val(fx.hglO), want.hglO, `${file}: 高光不透明度`);
  assert.equal(val(fx.sdwO), want.sdwO, `${file}: 阴影不透明度`);
  assert.equal(val(fx.srgR), 100, `${file}: 深度`);
  assert.equal(val(fx.Lald), 30, `${file}: 高度角`);
  assert.equal(fx.uglg, want.uglg, `${file}: 全局光`);
  assert.deepEqual([fx.hglC['Rd  '], fx.hglC['Grn '], fx.hglC['Bl  ']], want.hglC, `${file}: 高光色`);
  assert.deepEqual([fx.sdwC['Rd  '], fx.sdwC['Grn '], fx.sdwC['Bl  ']], want.sdwC, `${file}: 阴影色`);
  const raster = await parsePsdRaster(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), { strictChannels: false });
  const rl = raster.layers.find(l => l.effects?.ebbl);
  assert.ok(rl, `${file}: psd-raster 也拿到斜面效果`);
  assert.equal(rl.effects.ebbl.bvlS.value, want.bvlS);
  bevels++;
}
if (bevels) console.log(`✓ 旧版斜面浮雕：${bevels} 个只有 lrFX 的真实样本与 PS 2026 自己生成的 lfx2 字段一致`);

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createPsd } from '../../core/psd-new.js';
import { parsePsdDocument, serializePsdDocument } from '../../core/psd-document.js';
import { rasterizeSmartObjects } from '../../core/rasterize-smart-objects.js';
import { convertDocument } from '../../core/doc-mode.js';
import { sRGBProfile } from '../../core/icc.js';
import { parseSmartObjects, isIncrementalOp, extractLayerFragment, applyFragmentPatch } from '../../core/psd-parse.js';
import { applyEdits, listOps } from '../../core/psd-edit.js';
import * as textMesh from '../../core/mesh.js';
import { warpTessPlan, warpMap } from '../../core/text-warp.js';
import * as core from '../../core/index.js';
import * as engine from '../../core/engine.js';
import * as app from '../../core/app.js';
import { parseAdditionalBlock, writeAdditionalBlock, listAdditionalKeys } from '../../core/psd-additional.js';
import * as filterCache from '../../core/psd-filter-effects.js';
import { encodeChannel } from '../../core/psd-image.js';

const same = (a, b, message) => assert.deepEqual(new Uint8Array(a), new Uint8Array(b), message);
const native = fs.readFileSync(new URL('./fixtures/import-smart-object.psd', import.meta.url));
const placedBlock = parsePsdDocument(native).layers.find(layer => layer.smartObject).additionalBlocks.find(b => b.key === 'SoLd');
const SO_KEYS = new Set(['SoLd', 'PlLd', 'plLd', 'SoLE', 'FEid', 'FXid', 'FMsk', 'PxSD']);
for (const key of SO_KEYS) assert.equal(listAdditionalKeys().find(item => item.key === key).kind, 'raw', `${key} 只保留原始载荷`);
const readOnly = parseAdditionalBlock('SoLd', placedBlock._raw);
readOnly.desc.Idnt = 'changed';
same(writeAdditionalBlock('SoLd', readOnly), placedBlock._raw, '只读源描述符不能通过模型改写');
assert.equal('writeFilterEffectsBlock' in filterCache, false);
assert.equal('writeFilterEffects' in filterCache, false);

function verify(input) {
  const before = parsePsdDocument(input), snapshot = new Uint8Array(input instanceof ArrayBuffer ? input : input.buffer.slice(input.byteOffset, input.byteOffset + input.byteLength));
  const result = rasterizeSmartObjects(input), after = parsePsdDocument(result);
  assert.ok(result instanceof ArrayBuffer);
  same(input, snapshot, '导入不修改源文件');
  assert.equal(after.header.depth, before.header.depth);
  assert.equal(after.header.psb, before.header.psb);
  assert.equal(after.layers.length, before.layers.length);
  assert.equal(parseSmartObjects(result).length, 0);
  assert.ok(!after.layers.some(l => l.smartObject));
  for (const [i, layer] of before.layers.entries()) {
    const out = after.layers[i];
    assert.deepEqual(out.bounds, layer.bounds);
    assert.deepEqual(out.blend, layer.blend);
    assert.equal(out.channels.length, layer.channels.length);
    for (let c = 0; c < layer.channels.length; c++) same(out.channels[c]._raw, layer.channels[c]._raw, '缓存通道逐字节保留');
    if (!layer.smartObject) same(new Uint8Array(result).subarray(out._off.recordStart, out._off.recordEnd),
      snapshot.subarray(layer._off.recordStart, layer._off.recordEnd), '非智能对象图层记录逐字节保留');
    else assert.ok(out.additionalBlocks.every(b => !SO_KEYS.has(b.key)));
  }
  same(after.imageData._raw, before.imageData._raw, '合并预览不重渲染');
  same(after.imageResources._raw, before.imageResources._raw, '原图像资源不改写');
  assert.equal(after.linkedFiles.length, 0, '移除孤立的内嵌源文件');
  assert.equal(rasterizeSmartObjects(result), result, '重复处理不复制像素或改写');
}

verify(native);
for (const compression of [0, 2, 3]) {
  const doc = parsePsdDocument(native), layer = doc.layers.find(layer => layer.smartObject);
  const width = layer.bounds.right - layer.bounds.left, height = layer.bounds.bottom - layer.bounds.top;
  for (const channel of layer.channels) {
    const raw = encodeChannel({ data: new Uint8Array(width * height).fill(80), width, height, depth: 8, compression, withHeader: true });
    Object.assign(channel, { _raw: raw, length: raw.length });
  }
  verify(serializePsdDocument(doc));
}
const aliases = parsePsdDocument(native);
const object = aliases.layers.find(layer => layer.smartObject);
object.additionalBlocks = object.additionalBlocks.filter(block => !SO_KEYS.has(block.key));
for (const key of ['plLd', 'SoLE', 'FEid', 'FXid', 'FMsk', 'PxSD']) object.additionalBlocks.push({
  sig: '8BIM', key, isBig: false, length: 4, _raw: new Uint8Array([1, 2, 3, 4]), _pad: new Uint8Array(0), model: null,
});
verify(serializePsdDocument(aliases));
for (const mutate of [
  layer => { layer.channels = []; },
  layer => { layer.channels = layer.channels.filter(channel => channel.id !== 1); },
  layer => { Object.assign(layer.channels[0], { _raw: new Uint8Array([0, 0]), length: 2 }); },
  layer => { Object.assign(layer.channels[0], { _raw: new Uint8Array([0, 2]), length: 2 }); },
  layer => { const data = new Uint8Array(8); data[1] = 1; Object.assign(layer.channels[0], { _raw: data, length: data.length }); },
]) {
  const doc = parsePsdDocument(native);
  mutate(doc.layers.find(layer => layer.smartObject));
  const bad = serializePsdDocument(doc), before = bad.slice();
  assert.throws(() => rasterizeSmartObjects(bad), /缺少完整缓存像素/);
  same(bad, before, '缺少缓存时原文件不变');
}
const empty = parsePsdDocument(native), emptyObject = empty.layers.find(layer => layer.smartObject);
emptyObject.bounds = { top: 0, left: 0, bottom: 0, right: 0 };
emptyObject.channels = [];
verify(serializePsdDocument(empty));
const cmyk = parsePsdDocument(createPsd({ width: 4, height: 3, mode: 'cmyk' }));
cmyk.layers[0].additionalBlocks.push({ ...placedBlock, model: null });
cmyk.layers[0].channels = cmyk.layers[0].channels.filter(channel => channel.id !== 3);
assert.throws(() => rasterizeSmartObjects(serializePsdDocument(cmyk)), /缺少完整缓存像素/, 'CMYK 必须有 K 缓存通道');
for (const psb of [false, true]) for (const depth of [8, 16, 32]) for (const alternate of [false, true]) {
  let bytes = createPsd({ width: 4, height: 3, depth: Math.min(depth, 16), psb });
  if (depth === 32) bytes = convertDocument(bytes, { mode: 'rgb', depth }, { srcProfile: sRGBProfile(), dstProfile: sRGBProfile() }).buffer;
  bytes = applyEdits(bytes, [{ op: 'createLayer', name: 'untouched' }]).buffer;
  const doc = parsePsdDocument(bytes);
  doc.layers[0].additionalBlocks.push({ ...placedBlock, model: null });
  if (alternate) {
    const layerInfo = doc.layerInfo;
    doc.layerInfo = { present: false, layers: [], tail: new Uint8Array(0) };
    doc.globalAdditional.push({ sig: '8BIM', key: depth === 16 ? 'Lr16' : depth === 32 ? 'Lr32' : 'Layr',
      isBig: psb, layerInfo, length: 0, _pad: new Uint8Array(0) });
  }
  verify(serializePsdDocument(doc));
}
const plain = createPsd({ width: 2, height: 2 });
assert.equal(rasterizeSmartObjects(plain), plain);
for (const op of ['convertToSmartObject', 'detachSmartObject', 'addGallerySmartFilter', 'setStackMode', 'setSmartFilterEntry']) assert.ok(!listOps().includes(op));
for (const op of ['deform', 'setMesh', 'setSmartObjectDescriptor']) assert.equal(isIncrementalOp(op), false);
assert.throws(() => extractLayerFragment(plain, { layerIndex: 0, kind: 'placedBlocks' }), /未知片段类型/);
assert.throws(() => applyFragmentPatch(plain, { layerIndex: 0, kind: 'placedBlocks' }), /未知片段类型/);
assert.deepEqual(Object.keys(textMesh), ['warpSubdivisionPlan']);
for (const file of ['warp.js', 'deform-create.js', 'psd-deform.js', 'puppet-solve.js', 'perspective-solve.js',
  'perspective-field.js', 'perspective-domain.js', 'perspective-render.js', 'path-warp.js', 'transform-warp-presets.js',
  'transform-warp-cylinder.js', 'warp-cache-basis.js', 'warp-control-selection.js', 'psd-edit-smart.js', 'psd-linked-so.js',
  'so-convert.js', 'psd-edit-gallery.js', 'smart-filter-mask.js', 'smart-filter-spec.js', 'smart-filter-render.js', 'source-bake.js']) assert.equal(fs.existsSync(new URL('../../core/' + file, import.meta.url)), false, `${file} 必须移除`);
for (const exports of [core, engine, app]) for (const name of ['renderWarp', 'splitMeshU', 'splitMeshV', 'moveControlPoint',
  'dragSurfacePoint', 'tessellateWarp', 'buildDeformMesh', 'createPerspectiveDeform', 'createPuppetDeform', 'applyPuppetPins',
  'solvePerspectivePoints', 'bakeSourceRaster', 'smartObjectFragment', 'replacePlacedBlocks', 'spliceLayerBlocks', 'buildFilterEffectsPatch']) {
  assert.equal(name in exports, false, `${name} 不再公开`);
}
assert.ok(warpTessPlan({ style: 'warpArc', bend: 0.3 }, 200, 60).NU > 0);
assert.ok(warpMap({ style: 'warpArc', bend: 0.3 })(0.5, 0.5).every(Number.isFinite));
console.log('✓ 缓存像素导入：PSD/PSB、8/16/32 位、备用层信息、原通道与普通图层保留；专有写入入口移除，文字变形保留');

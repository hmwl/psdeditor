import assert from 'node:assert/strict';
import { writePsd } from '../../core/psd-write.js';
import { applyEdits } from '../../core/psd-edit.js';
import { createEffectTemplate, listCreatableEffects } from '../../core/psd-edit-create.js';
import { parseLayerTree, parsePsdFull, writeLayerProperties, replaceLayerBlock } from '../../core/psd-parse.js';
import { serializeDescriptor } from '../../core/psd-descriptor.js';

const bounds = { left: 0, top: 0, right: 2, bottom: 2 };
const pixelFile = writePsd({ width: 2, height: 2, layers: [{ name: 'Pixels', bounds, rgba: new Uint8Array(16).fill(255) }] });
const grouped = applyEdits(pixelFile, [{ op: 'groupLayers', indices: [0], name: 'Group' }]).buffer;
const group = parseLayerTree(grouped).flat.find(l => l.groupType === 1);
const collapsed = writeLayerProperties(grouped.slice(0), [{ index: group.index, groupCollapsed: true }]);
assert.equal(parseLayerTree(collapsed).flat[group.index].groupType, 2);
assert.deepEqual(new Uint8Array(writeLayerProperties(collapsed.slice(0), [{ index: group.index, groupCollapsed: false }])), new Uint8Array(grouped), 'Opening and closing a group changes only the section divider flag');
assert.throws(() => writeLayerProperties(grouped.slice(0), [{ index: 1, groupCollapsed: true }]), /组头/);
assert.throws(() => writeLayerProperties(grouped.slice(0), [{ index: group.index, groupCollapsed: 1 }]), /布尔/);

let effectsFile = applyEdits(pixelFile, [{ op: 'addLayerEffect', index: 0, effect: 'dropShadow' }]).buffer;
const effects = parsePsdFull(effectsFile).layers[0].effects;

for (const [canon, spec] of Object.entries(listCreatableEffects())) {
  const fx = createEffectTemplate(canon);
  assert.ok(fx, `${canon} 应有默认效果描述符`);
  for (const contour of ['TrnS', 'MpgS']) {
    if (fx[contour]) assert.ok((fx[contour]['Crv '] || []).length >= 2, `${canon} 的 ${contour} 等高线至少要有两个端点`);
  }
  if (spec.needsResource) continue;
  const one = parsePsdFull(applyEdits(pixelFile, [{ op: 'addLayerEffect', index: 0, effect: canon }]).buffer).layers[0].effects;
  assert.ok(one && one[fx.__classID], `${canon} 写入后应能被解析回来`);
}
effects.dropShadowMulti = [{ ...effects.DrSh, present: false }, { ...effects.DrSh, present: true, enab: false }];
effects.SoFi = { __name: '', __classID: 'SoFi', enab: true, present: false };
delete effects.DrSh;
const encodedEffects = serializeDescriptor(effects), block = new Uint8Array(8 + encodedEffects.length);
new DataView(block.buffer).setUint32(4, 16); block.set(encodedEffects, 8);
const effectKey = parsePsdFull(effectsFile).layers[0].blocks.find(b => ['lfx2', 'lfxs', 'lmfx'].includes(b.key)).key;
effectsFile = replaceLayerBlock(effectsFile, 0, effectKey, block);
assert.deepEqual(parseLayerTree(effectsFile).flat[0].effects.map(e => [e.key, e.at, e.enabled]), [['DrSh', 1, false]], 'Absent placeholders are hidden without dropping disabled present effects or changing their writeback indices');

console.log('✓ 组折叠字节往返、效果 present/disabled/索引');

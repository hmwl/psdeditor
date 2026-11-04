
import assert from 'node:assert/strict';
import { writePsd } from '../../core/psd-write.js';
import { writeImageResource, removeImageResource } from '../../core/psd-write.js';
import { parseResourcesSection, resourceHandler } from '../../core/psd-resources.js';

const h1032 = resourceHandler(1032), h1092 = resourceHandler(1092);
assert.ok(h1032?.write && h1092?.write);


const model = { gridHorizontal: 576, gridVertical: 576,
  guides: [{ location: 40 * 32, vertical: true }, { location: 10 * 32, vertical: false }] };
const b1032 = h1032.write(model);
assert.equal(new DataView(b1032.buffer).getUint32(0), 1, '1032 版本默认 1');
assert.deepEqual([...b1032.subarray(16)], [0, 0, 5, 0, 0, 0, 0, 1, 0x40, 1], '垂直=0，水平=1，坐标 ×32');

const b1092 = h1092.write(model);
assert.equal(new DataView(b1092.buffer).getUint32(0), 2, '1092 版本默认 2');
assert.equal(b1092.length, 16 + 2 * 9);
assert.deepEqual([...b1092.subarray(16 + 4, 16 + 9)], [0, 0, 0x4a, 0xff, 0xff], '1092 条目方向后跟 4 字节颜色');


const native = new Uint8Array([
  0, 0, 0, 2, 0, 0, 2, 0x40, 0, 0, 2, 0x40, 0, 0, 0, 2,
  0, 1, 0xf4, 0, 1, 0, 0x4a, 0xff, 0xff,
  0, 2, 0x32, 0x80, 0, 0, 0x4a, 0xff, 0xff,
]);
const parsed = h1092.parse(native);
assert.equal(parsed.version, 2);
assert.deepEqual(parsed.guides.map(g => [g.locationPx, g.vertical, g.color]), [[4000, false, 0x4affff], [4500, true, 0x4affff]]);
assert.deepEqual(new Uint8Array(h1092.write(parsed)), native, '1092 语义往返逐字节一致');


const base = writePsd({ width: 2, height: 2, layers: [{ name: 'P', bounds: { left: 0, top: 0, right: 2, bottom: 2 }, rgba: new Uint8Array(16).fill(255) }] });
let psd = writeImageResource(base, 1032, h1032.write(model));
psd = writeImageResource(psd, 1092, h1092.write(model));
let list = parseResourcesSection(psd).resources;
assert.deepEqual(list.find(r => r.id === 1032).data.guides.map(g => g.vertical), [true, false]);
assert.deepEqual(list.find(r => r.id === 1092).data.guides.map(g => [g.vertical, g.color]), [[true, 0x4affff], [false, 0x4affff]]);
psd = removeImageResource(psd, 1032);
psd = removeImageResource(psd, 1092);
list = parseResourcesSection(psd).resources;
assert.ok(!list.some(r => r.id === 1032 || r.id === 1092), '删除后两条参考线资源都不在');
console.log('✓ 参考线 1032/1092：方向、版本、颜色、PS 原生布局往返与删除');

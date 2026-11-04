import assert from 'node:assert/strict';
import { applyAdjustment } from '../../core/adjust.js';
import { writePsd } from '../../core/psd-write.js';
import { applyEdits } from '../../core/psd-edit.js';






const ramp = new Uint8Array(256 * 4);
for (let g = 0; g < 256; g++) { ramp[g * 4] = ramp[g * 4 + 1] = ramp[g * 4 + 2] = g; ramp[g * 4 + 3] = 255; }
const run = (values, pixels = ramp) => applyAdjustment(pixels, pixels.length / 4, 1, { type: 'posterize', ...values });

for (const [levels, steps] of [[3, [0, 127, 255]], [4, [0, 85, 170, 255]], [5, [0, 63, 127, 191, 255]], [6, [0, 51, 102, 153, 204, 255]]]) {
  const out = run({ levels });
  const got = [...new Set(Array.from({ length: 256 }, (_, g) => out[g * 4]))].sort((a, b) => a - b);
  assert.deepEqual(got, steps, `色调分离 ${levels} 级的输出级差`);
}


for (const [rgb, want] of [[[0, 217, 0], 255], [[217, 92, 79], 255], [[217, 79, 145], 255], [[127, 127, 127], 0], [[128, 128, 128], 255]]) {
  const out = applyAdjustment(new Uint8Array([...rgb, 255]), 1, 1, { type: 'threshold', level: 128 });
  assert.equal(out[0], want, `阈值 ${rgb} @128`);
}


{
  const out = applyAdjustment(new Uint8Array([10, 200, 130, 255]), 1, 1, { type: 'invert' });
  assert.deepEqual([...out], [245, 55, 125, 255]);
}


{
  const base = writePsd({ width: 4, height: 4, layers: [{ name: 'b', bounds: { left: 0, top: 0, right: 4, bottom: 4 }, rgba: new Uint8Array(64).fill(255) }], composite: new Uint8Array(64).fill(255) });
  for (const [key, op, data] of [
    ['post', { kind: 'posterize', values: { levels: 5 } }, [0, 5, 0, 0]],
    ['thrs', { kind: 'threshold', values: { level: 128 } }, [0, 128, 0, 0]],
  ]) {
    const bytes = Buffer.from(applyEdits(base, [{ op: 'addAdjustmentLayer', ...op }]).buffer);
    const at = bytes.indexOf(Buffer.from('8BIM' + key, 'latin1'));
    assert.ok(at > 0, `找到 ${key} 块`);
    assert.equal(bytes.readUInt32BE(at + 8), 4, `${key} 块长度（PS 含补零）`);
    assert.deepEqual([...bytes.subarray(at + 12, at + 16)], data, `${key} 块数据`);
  }
}

console.log('✓ 色调分离/阈值/反相：PS 级差与 0.30/0.59/0.11 阈值，post/thrs 块 4 字节补零');

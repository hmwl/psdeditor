import assert from 'node:assert/strict';
import { applyAdjustment } from '../../core/adjust.js';
import { writePsd } from '../../core/psd-write.js';
import { applyEdits } from '../../core/psd-edit.js';






{
  const px = new Uint8Array([100, 150, 200, 255]);
  const out = applyAdjustment(px, 1, 1, {
    type: 'channelMixer',
    red: { red: 120, green: -20, blue: 10, constant: 5 },
    green: { red: 10, green: 90, blue: 0, constant: -3 },
    blue: { red: 0, green: 5, blue: 110, constant: 0 },
  });
  assert.deepEqual([...out], [123, 137, 228, 255], 'RGB 行列式');
  const mono = applyAdjustment(new Uint8Array([192, 64, 128, 255]), 1, 1,
    { type: 'channelMixer', monochrome: true, gray: { red: 50, green: 30, blue: 20, constant: 0 } });
  assert.deepEqual([...mono], [141, 141, 141, 255], '单色灰度 = 50/30/20');
  const clipped = applyAdjustment(new Uint8Array([255, 255, 0, 255]), 1, 1,
    { type: 'channelMixer', red: { red: 200, green: 200, blue: 0, constant: 0 } });
  assert.equal(clipped[0], 255, '超出 255 夹紧');
}

const base = writePsd({ width: 4, height: 4, layers: [{ name: 'b', bounds: { left: 0, top: 0, right: 4, bottom: 4 }, rgba: new Uint8Array(64).fill(255) }], composite: new Uint8Array(64).fill(255) });

function rowsOf(buffer) {
  const bytes = Buffer.from(buffer);
  const at = bytes.indexOf(Buffer.from('8BIMmixr', 'latin1'));
  assert.ok(at > 0, '找到 mixr 块');
  const len = bytes.readUInt32BE(at + 8);
  let p = at + 12;
  const version = bytes.readUInt16BE(p); p += 2;
  const monochrome = bytes.readUInt16BE(p); p += 2;
  const rows = [];
  while (p + 10 <= at + 12 + len) {
    rows.push([0, 1, 2, 3, 4].map(i => bytes.readInt16BE(p + i * 2)));
    p += 10;
  }
  return { version, monochrome, rows };
}


{
  const r = rowsOf(applyEdits(base, [{ op: 'addAdjustmentLayer', kind: 'channelMixer', values: {
    red: { red: 120, green: -20, blue: 10, constant: 5 },
    green: { red: 10, green: 90, blue: 0, constant: -3 },
    blue: { red: 0, green: 5, blue: 110, constant: 0 } } }]).buffer);
  assert.equal(r.version, 1);
  assert.equal(r.monochrome, 0);
  assert.deepEqual(r.rows, [[120, -20, 10, 0, 5], [10, 90, 0, 0, -3], [0, 5, 110, 0, 0], [0, 0, 0, 0, 0]]);
}


{
  const r = rowsOf(applyEdits(base, [{ op: 'addAdjustmentLayer', kind: 'channelMixer', values: {
    monochrome: true, gray: { red: 50, green: 30, blue: 20, constant: 0 } } }]).buffer);
  assert.equal(r.monochrome, 1);
  assert.deepEqual(r.rows, Array(4).fill([50, 30, 20, 0, 0]));
}



{
  const editorPayload = {
    op: 'addAdjustmentLayer', kind: 'channelMixer', values: {
      monochrome: false,
      red: { red: 120, green: -20, blue: 10, constant: 5 },
      green: { red: 10, green: 90, blue: 0, constant: -3 },
      blue: { red: 0, green: 5, blue: 110, constant: 0 },
    },
  };
  const r = rowsOf(applyEdits(base, [editorPayload]).buffer);
  assert.deepEqual(r.rows, [[120, -20, 10, 0, 5], [10, 90, 0, 0, -3], [0, 5, 110, 0, 0], [0, 0, 0, 0, 0]]);
  const r2 = rowsOf(applyEdits(base, [{ op: 'addAdjustmentLayer', kind: 'channelMixer', values: {
    monochrome: true, gray: { red: 50, green: 30, blue: 20, constant: 0 } } }]).buffer);
  assert.deepEqual(r2.rows, Array(4).fill([50, 30, 20, 0, 0]));
}

console.log('✓ 通道混合器：百分比矩阵 + 常数、单色四组同值（PS 读第一组）、越界夹紧');

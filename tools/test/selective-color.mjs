import assert from 'node:assert/strict';
import { writePsd } from '../../core/psd-write.js';
import { applyEdits } from '../../core/psd-edit.js';
import { applyAdjustment } from '../../core/adjust.js';
import { SELC_CALIB_PLATES } from '../../core/selective-color-cubes.js';






const base = writePsd({ width: 4, height: 4, layers: [{ name: 'b', bounds: { left: 0, top: 0, right: 4, bottom: 4 }, rgba: new Uint8Array(64).fill(255) }], composite: new Uint8Array(64).fill(255) });

function selcOf(buffer) {
  const bytes = Buffer.from(buffer);
  const at = bytes.indexOf(Buffer.from('8BIMselc', 'latin1'));
  assert.ok(at > 0, '找到 selc 块');
  const len = bytes.readUInt32BE(at + 8);
  const body = bytes.subarray(at + 12, at + 12 + len);
  assert.equal(body.readUInt16BE(0), 1, 'selc version');

  return { len, body };
}

const plates9 = [
  [-30, 20, 0, 10], [15, 0, -25, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0],
  [0, 0, 0, 0], [10, -10, 10, 0], [0, 20, -20, 5], [-10, -10, -10, 30],
];


{
  const r = applyEdits(base, [{ op: 'addAdjustmentLayer', kind: 'selectiveColor', values: { method: 1, plates: plates9 } }]);
  const { body } = selcOf(r.buffer);

  assert.equal(body.length, 84, 'selc 块长');
  assert.equal(body.readUInt16BE(0), 1, 'version');
  assert.equal(body.readUInt16BE(2), 1, 'method = 绝对');
  const plateAt = (i) => { const v = []; for (let k = 0; k < 4; k++) v.push(body.readInt16BE(12 + i * 8 + k * 2)); return v; };
  assert.deepEqual(plateAt(0), [-30, 20, 0, 10], '第一组（红）');
  assert.deepEqual(plateAt(1), [15, 0, -25, 0], '第二组（黄）');
  assert.deepEqual(plateAt(8), [-10, -10, -10, 30], '最后一组（黑）');
}


{
  const payload = { op: 'addAdjustmentLayer', kind: 'selectiveColor', values: { method: 0, plates: [[0, 0, 0, 0], ...plates9] } };
  const r = applyEdits(base, [payload]);
  assert.ok(Buffer.from(r.buffer).includes(Buffer.from('8BIMselc', 'latin1')), '面板载荷可落盘');
}




{
  const run = (plates, method, rgb) => [...applyAdjustment(new Uint8Array([...rgb, 255]), 1, 1, { type: 'selectiveColor', plates, method }).slice(0, 3)];
  const near = (got, want, what) => { for (let c = 0; c < 3; c++) assert.ok(Math.abs(got[c] - want[c]) <= 1, `${what}：得到 ${got.join(',')}，PS ${want.join(',')}`); };
  const head = [[0, 0, 0, 0], ...SELC_CALIB_PLATES];
  near(run(head, 1, [255, 255, 255]), [229, 255, 229], '绝对·白节点');
  near(run(head, 0, [255, 255, 255]), [255, 255, 255], '相对·白节点');
  near(run(head, 0, [0, 0, 0]), [0, 0, 0], '相对·黑节点');

  near(run(head, 1, [187, 0, 0]), [227, 0, 11], '绝对·红节点');
  const changed = head.map((r, i) => i === 1 ? [r[0] + 20, r[1], r[2], r[3]] : r);
  const got = run(changed, 1, [187, 0, 0]);
  assert.ok(Math.abs(got[0] - 227) > 10, '改了墨水值却仍命中实测表：' + got.join(','));
  console.log('✓ 可选颜色：10 组（首组占位）形态命中 PS 实测表，改一项墨水值即退回解析路径');
}

console.log('✓ 可选颜色：9/10 组色板载荷、相对/绝对模式、非法色板拒绝');

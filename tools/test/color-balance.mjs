import assert from 'node:assert/strict';
import { applyAdjustment } from '../../core/adjust.js';
import { colorBalanceCurve } from '../../core/color-balance-curves.js';







const ramp = new Uint8Array(256 * 4);
for (let g = 0; g < 256; g++) { ramp[g * 4] = ramp[g * 4 + 1] = ramp[g * 4 + 2] = g; ramp[g * 4 + 3] = 255; }
const cb = (v) => applyAdjustment(ramp, 256, 1, {
  type: 'colorBalance', shadows: [0, 0, 0], midtones: [0, 0, 0], highlights: [0, 0, 0],
  preserveLuminosity: false, ...v,
});
const at = (out, g, ch) => out[g * 4 + ch];



{
  const o = cb({ shadows: [100, 0, 0] });
  assert.equal(at(o, 32, 0), 59); assert.equal(at(o, 64, 0), 96); assert.equal(at(o, 128, 0), 156);
  assert.equal(at(o, 64, 1), 64, '阴影 R 滑块不动 G');
}
{
  const o = cb({ midtones: [0, 100, 0] });
  assert.equal(at(o, 32, 1), 90); assert.equal(at(o, 64, 1), 128); assert.equal(at(o, 128, 1), 181);
  assert.equal(at(o, 64, 0), 64, '中间调 G 滑块不动 R');
}
{
  const o = cb({ highlights: [0, 0, 100] });
  assert.equal(at(o, 64, 2), 136); assert.equal(at(o, 128, 2), 223); assert.equal(at(o, 192, 2), 255);
}


{
  const o = cb({ shadows: [-30, 0, 0], midtones: [15, 0, 0] });
  assert.ok(Math.abs(at(o, 32, 0) - 2) <= 5);
  for (const [g, want] of [[64, 39], [96, 75], [128, 111]]) assert.ok(Math.abs(at(o, g, 0) - want) <= 1, `组合 ${g}：PS ${want}`);
}


assert.equal(colorBalanceCurve('shadows', 0)[123], 123);
assert.equal(colorBalanceCurve('shadows', 100)[64], 96);
assert.equal(colorBalanceCurve('highlights', 100)[128], 223);
{
  const c50 = colorBalanceCurve('midtones', 50), c25 = colorBalanceCurve('midtones', 25);
  for (const i of [64, 128, 200, 255]) {
    assert.ok(Math.abs((c50[i] - i) - (c25[i] - i) * 2) <= 3, `中间调 +50 ≈ 2×+25（${i}）`);
  }
}



const preserve = (bands, v, ch) => {
  const out = applyAdjustment(new Uint8Array([v, v, v, 255]), 1, 1, { type: 'colorBalance', preserveLuminosity: true, ...bands });
  return out[ch];
};
for (const [bands, ch, pts] of [
  [{ shadows: [0, 0, 0], midtones: [100, 0, 0], highlights: [0, 0, 0] }, 0, [[1, 3], [4, 10], [8, 20], [16, 36], [64, 96], [128, 156]]],
  [{ shadows: [-30, 10, 20], midtones: [15, -20, 10], highlights: [0, 25, -15] }, 1, [[1, 0], [4, 0], [8, 0], [16, 4], [64, 56], [128, 136]]],
  [{ shadows: [100, -100, 0], midtones: [100, -100, 30], highlights: [0, 100, -100] }, 0, [[1, 8], [2, 12], [4, 26], [8, 46], [16, 80], [100, 205], [155, 255]]],
  [{ shadows: [-60, 33, -15], midtones: [-40, 89, -57], highlights: [75, -20, 31] }, 1, [[1, 3], [4, 12], [8, 24], [16, 44], [111, 155], [122, 164], [192, 215]]],
]) {
  for (const [x, want] of pts) assert.equal(preserve(bands, x, ch), want, `保留明度 ch${ch} 输入 ${x}`);
}

console.log('✓ 色彩平衡：逐通道曲线 + 高光→阴影→中间调顺序（PS 灰阶实测）');

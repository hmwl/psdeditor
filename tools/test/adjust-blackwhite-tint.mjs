import assert from 'node:assert/strict';
import { applyAdjustment } from '../../core/adjust.js';
import { adjustmentRenderParams } from '../../core/compose.js';







const bw = (values) => {
  const rgba = new Uint8Array(4 * 256);
  for (let g = 0; g < 256; g++) { rgba[g * 4] = rgba[g * 4 + 1] = rgba[g * 4 + 2] = g; rgba[g * 4 + 3] = 255; }
  return applyAdjustment(rgba, 256, 1, { type: 'blackWhite', ...values });
};
const px = (out, g) => [out[g * 4], out[g * 4 + 1], out[g * 4 + 2]];


{
  const out = bw({});
  const one = (r, g, b) => {
    const rgba = new Uint8Array([r, g, b, 255]);
    return applyAdjustment(rgba, 1, 1, { type: 'blackWhite' })[0];
  };
  assert.equal(one(255, 0, 0), 102, '纯红 → 102');
  assert.equal(one(255, 255, 0), 153, '纯黄 → 153');
  assert.equal(one(0, 255, 0), 102, '纯绿 → 102');
  assert.equal(one(0, 255, 255), 153, '纯青 → 153');
  assert.equal(one(0, 0, 255), 51, '纯蓝 → 51');
  assert.equal(one(255, 0, 255), 204, '纯洋红 → 204');
  assert.equal(px(out, 0).join(), '0,0,0');
  assert.equal(px(out, 255).join(), '255,255,255');
}


{
  const rgba = new Uint8Array([217, 213, 214, 255]);
  const out = applyAdjustment(rgba, 1, 1,
    { type: 'blackWhite', red: 20, yellow: 80, green: 30, cyan: 70, blue: 10, magenta: 90 });
  assert.equal(out[0], 214, 'PS 在 .5 处向下取整');
}



const cases = [
  [[218, 194, 161], [[0, 0, 0], [2, 1, 1], [13, 8, 1], [51, 30, 1], [85, 61, 28], [149, 125, 92], [213, 189, 156], [255, 255, 255]]],
  [[220, 40, 40], [[0, 0, 0], [3, 1, 1], [27, 1, 1], [107, 1, 1], [190, 10, 10], [254, 74, 74], [255, 166, 166], [255, 255, 255]]],
  [[40, 200, 80], [[0, 0, 0], [1, 2, 1], [1, 13, 4], [1, 52, 14], [1, 104, 27], [30, 190, 70], [94, 254, 134], [255, 255, 255]]],
  [[60, 90, 230], [[0, 0, 0], [1, 1, 5], [1, 8, 38], [1, 28, 151], [28, 58, 198], [95, 123, 255], [176, 190, 255], [255, 255, 255]]],
  [[250, 230, 40], [[0, 0, 0], [1, 1, 1], [10, 9, 1], [38, 35, 1], [77, 69, 1], [154, 139, 1], [227, 207, 17], [255, 255, 255]]],
];
const levels = [0, 1, 8, 32, 64, 128, 192, 255];
for (const [tintColor, expect] of cases) {
  const out = bw({ useTint: true, tintColor });
  levels.forEach((g, i) => {
    const got = px(out, g), want = expect[i];


    const inGamut = tintColor.every((c) => c + g - ((77 * tintColor[0] + 151 * tintColor[1] + 28 * tintColor[2]) >> 8) >= 0
      && c + g - ((77 * tintColor[0] + 151 * tintColor[1] + 28 * tintColor[2]) >> 8) <= 255);
    got.forEach((v, k) => {
      if (inGamut) assert.equal(v, want[k], `色调 ${tintColor} 在灰阶 ${g} 通道 ${k}`);
      else assert.ok(Math.abs(v - want[k]) <= 1, `色调 ${tintColor} 在灰阶 ${g} 通道 ${k}：${got} vs ${want}`);
    });
  });
}


for (const c of [[255, 255, 255], [0, 0, 0], [200, 200, 200]]) {
  const out = bw({ useTint: true, tintColor: c });
  for (const g of [0, 1, 64, 128, 222, 255]) assert.equal(px(out, g).join(), `${g},${g},${g}`);
}


{
  const params = adjustmentRenderParams({
    key: 'blwh',
    params: { desc: { 'Rd  ': 20, Yllw: 80, 'Grn ': 30, 'Cyn ': 70, 'Bl  ': 10, Mgnt: 90, useTint: false } },
  });
  assert.equal(params.cyan, 70, '黑白青色权重来自 "Cyn " 键');
  assert.equal(params.red, 20);
  assert.equal(params.magenta, 90);
}

console.log('✓ 黑白调整：六色权重、.5 向下取整、着色 = 颜色混合（PS 灰阶 LUT 实拍）');

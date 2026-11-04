import assert from 'node:assert/strict';
import { applyAdjustment } from '../../core/adjust.js';








const filter = (color, lp) => {
  const rgba = new Uint8Array([color[0], color[1], color[2], 255]);
  return applyAdjustment(rgba, 1, 1, { type: 'photoFilter', color: [255, 180, 80], density: 40, preserveLuminosity: lp });
};
const luma = (c) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const near = (got, want, tol, label) => {
  for (let k = 0; k < 3; k++) assert.ok(Math.abs(got[k] - want[k]) <= tol, `${label} 通道 ${k}：${got} vs ${want}`);
};


const cases = [
  [[217, 217, 217], [234, 212, 194], [217, 195, 177]],
  [[107, 217, 107], [128, 209, 92], [116, 197, 80]],
  [[217, 209, 45], [228, 206, 25], [210, 188, 7]],
];


for (const [c, lp, nolp] of cases) {
  near(filter(c, true), lp, 4, `保留明度 ${c}`);
  near(filter(c, false), nolp, 4, `不保留明度 ${c}`);
  const out = filter(c, true);
  assert.ok(Math.abs(luma(out) - luma(c)) <= 1.5, `保留明度应守住 Rec.601 亮度：${c} → ${out}`);
}


{
  const out = filter([0, 0, 217], true);
  near(out, [39, 1, 111], 8, '深蓝保留明度');
  assert.ok(Math.abs(luma(out) - luma([0, 0, 217])) <= 2, '深蓝缩放后亮度仍应守住');
}


{
  const out = filter([255, 0, 0], true);
  near(out, [244, 4, 4], 2, '纯红保留明度');
}


{
  const rgba = new Uint8Array([12, 200, 130, 255]);
  const out = applyAdjustment(rgba, 1, 1, { type: 'photoFilter', color: [255, 180, 80], density: 0, preserveLuminosity: true });
  assert.deepEqual([...out], [12, 200, 130, 255]);
}




{
  const psNode = (rgb, density) => [...applyAdjustment(new Uint8Array([...rgb, 255]), 1, 1,
    { type: 'photoFilter', color: [255, 180, 80], density, preserveLuminosity: false }).slice(0, 3)];
  const cases = [
    [[255, 0, 0], 100, [215, 0, 0]],
    [[0, 255, 0], 100, [101, 191, 0]],
    [[0, 0, 255], 100, [120, 0, 104]],
    [[0, 0, 255], 50, [86, 0, 199]],
    [[255, 0, 255], 50, [248, 0, 198]],
    [[0, 255, 255], 50, [111, 224, 195]],
    [[255, 0, 0], 25, [246, 0, 0]],
    [[255, 255, 255], 75, [255, 202, 151]],
  ];
  for (const [rgb, d, want] of cases) near(psNode(rgb, d), want, 1, `实测节点 ${rgb.join(',')} 密度${d}`);

  const lpNode = (rgb, density) => [...applyAdjustment(new Uint8Array([...rgb, 255]), 1, 1,
    { type: 'photoFilter', color: [255, 180, 80], density, preserveLuminosity: true }).slice(0, 3)];
  const lpCases = [
    [[255, 255, 255], 100, [255, 255, 255]],
    [[0, 0, 255], 100, [71, 1, 62]],
    [[0, 255, 0], 50, [71, 219, 1]],
    [[255, 0, 0], 25, [248, 2, 2]],
    [[0, 0, 255], 25, [40, 1, 149]],
  ];
  for (const [rgb, d, want] of lpCases) near(lpNode(rgb, d), want, 1, `LP 实测节点 ${rgb.join(',')} 密度${d}`);

  const other = [...applyAdjustment(new Uint8Array([0, 0, 255, 255]), 1, 1,
    { type: 'photoFilter', color: [240, 180, 80], density: 100, preserveLuminosity: false }).slice(0, 3)];
  assert.notDeepEqual(other, [120, 0, 104], '非标定色走了实测表');
}

console.log('✓ 照片滤镜：标定色走 PS 17³ 实测点变换（密度分段插值），其它色退回 ProPhoto 线性乘 + gamma 亮度偏移近似（PS 实拍）');

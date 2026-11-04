
import assert from 'node:assert/strict';
import { rasterizeVectorMask, rasterizeVectorMaskRegion } from '../../core/compose.js';

const W = 64, H = 64;
const pt = (x, y) => ({ type: 'knot', anchor: { x, y }, leaving: { x, y }, preceding: { x, y } });
const vm = {
  version: 3, flags: 0,
  path: { records: [
    { type: 'subpath', operation: 1, open: false },
    pt(0.03, 0.05), pt(0.7, 0.05), pt(0.7, 0.55), pt(0.03, 0.55),
  ] },
};
const check = (mask, label, tol = 0) => {
  const full = rasterizeVectorMask(mask, W, H);
  const regions = [[0, 0, W, H], [8, 8, 20, 20], [0, 30, 17, 34], [W - 5, H - 5, 5, 5], [20, 10, 1, 1]];
  for (const [x, y, w, h] of regions) {
    const part = rasterizeVectorMaskRegion(mask, W, H, x, y, w, h);
    assert.ok(part && part.length === w * h, `${label}: 区域尺寸错误`);
    for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) {
      const a = part[yy * w + xx], b = full[(y + yy) * W + x + xx];
      assert.ok(Math.abs(a - b) <= tol, `${label}: (${x + xx},${y + yy}) 区域 ${a} ≠ 整幅 ${b}`);
    }
  }
};
check(vm, '基础矩形');
check({ ...vm, invert: true }, '反相');
check({ ...vm, disabled: false, density: 180 }, '浓度');
check({ ...vm, feather: 2.5 }, '羽化');
check({ ...vm, feather: 2.5, density: 180, invert: true }, '羽化+浓度+反相');
const outside = rasterizeVectorMaskRegion(vm, W, H, 40, 40, 10, 10);
assert.ok(outside.every(v => v === 0), '路径外的区域应全为 0');
console.log('✓ 矢量蒙版区域光栅化与整幅结果一致（含羽化/浓度/反相/边缘块）');

import assert from 'node:assert/strict';
import { applyAdjustment } from '../../core/adjust.js';








const stops = [{ position: 0, color: [0, 0, 0], midpoint: 0.5 }, { position: 1, color: [255, 255, 255], midpoint: 0.5 }];
const map = (color, method = 'Gcls') => {
  const rgba = new Uint8Array([color[0], color[1], color[2], 255]);
  return applyAdjustment(rgba, 1, 1, { type: 'gradientMap', stops, reverse: false, method });
};


const curve = { 0: 0, 16: 9, 32: 22, 64: 52, 96: 89, 128: 128, 160: 168, 192: 204, 217: 228, 224: 234, 240: 246, 255: 255 };
for (const [g, want] of Object.entries(curve)) {
  const got = map([+g, +g, +g])[0];
  assert.ok(Math.abs(got - want) <= 1, `灰阶 ${g}：引擎 ${got} / PS ${want}`);
}


const colors = [[217, 180, 107], [145, 217, 0], [107, 217, 107], [180, 107, 217], [217, 0, 0]];
const expect = [194, 181, 182, 144, 53];
for (let i = 0; i < colors.length; i++) {
  const got = map(colors[i])[0];
  assert.ok(Math.abs(got - expect[i]) <= 1, `${colors[i]}：引擎 ${got} / PS ${expect[i]}`);
}



assert.equal(map([128, 128, 128], 'Smoo')[0], 100);

console.log('✓ 渐变映射：Rec.601 亮度 + 经典插值 S 曲线（PS 灰阶/彩色实拍）');

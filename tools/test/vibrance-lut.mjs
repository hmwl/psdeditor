import assert from 'node:assert/strict';
import { vibranceRGB, saturationRGB } from '../../core/vibrance-lut.js';





const VIB = [
  [103, 153, 37, 101, 154, 12, 102, 154, 28, 117, 148, 91],
  [36, 1, 160, 36, 0, 160, 36, 1, 160, 90, 84, 160],
  [77, 168, 157, 39, 171, 158, 63, 170, 158, 117, 154, 149],
  [124, 181, 28, 123, 182, 7, 123, 181, 20, 141, 179, 102],
  [139, 1, 195, 139, 0, 195, 139, 1, 195, 155, 103, 195],
  [83, 171, 13, 82, 171, 2, 82, 171, 8, 114, 170, 92],
  [85, 5, 132, 85, 1, 132, 85, 3, 132, 99, 69, 131],
  [234, 226, 174, 236, 225, 148, 235, 226, 164, 226, 224, 212],
  [125, 154, 174, 93, 147, 179, 114, 152, 176, 142, 148, 153],
  [84, 217, 170, 43, 219, 165, 68, 218, 168, 149, 211, 184],
  [41, 208, 169, 14, 209, 168, 31, 208, 169, 122, 206, 179],
  [79, 35, 87, 80, 12, 90, 79, 27, 88, 72, 55, 76],
];
const STRT = [
  [220, 241, 13, 203, 247, 0, 235, 235, 235],
  [225, 70, 169, 255, 0, 193, 140, 140, 140],
  [79, 254, 254, 0, 255, 255, 222, 222, 222],
  [212, 180, 7, 231, 169, 0, 190, 190, 190],
  [33, 121, 47, 0, 135, 0, 105, 105, 105],
  [15, 112, 102, 0, 126, 108, 96, 96, 96],
  [237, 120, 54, 255, 0, 0, 165, 165, 165],
  [92, 185, 36, 0, 203, 0, 165, 165, 165],
  [98, 79, 147, 109, 72, 186, 85, 85, 85],
  [201, 203, 92, 200, 204, 0, 202, 202, 202],
  [137, 39, 50, 172, 0, 0, 83, 83, 83],
  [211, 0, 83, 255, 0, 0, 120, 120, 120],
];
for (const c of VIB) {
  const [r, g, b] = c;
  const checks = [[vibranceRGB(r, g, b, 100), c.slice(3, 6), 2, '+100'], [vibranceRGB(r, g, b, 50), c.slice(6, 9), 5, '+50'], [vibranceRGB(r, g, b, -100), c.slice(9, 12), 2, '-100']];
  for (const [got, want, tol, tag] of checks) {
    for (let ch = 0; ch < 3; ch++) {
      const v = Math.round(got[ch]);
      assert.ok(Math.abs(v - want[ch]) <= tol, `vibrance ${tag} (${r},${g},${b}) ch${ch}: PS ${want[ch]}，引擎 ${v}`);
    }
  }
  assert.deepEqual(vibranceRGB(r, g, b, 0), [r, g, b]);
}
for (const c of STRT) {
  const [r, g, b] = c;
  for (const [got, want, tol, tag] of [[saturationRGB(r, g, b, 100), c.slice(3, 6), 10, '+100'], [saturationRGB(r, g, b, -100), c.slice(6, 9), 1, '-100']]) {
    for (let ch = 0; ch < 3; ch++) {
      const v = Math.round(got[ch]);
      assert.ok(Math.abs(v - want[ch]) <= tol, `Strt ${tag} (${r},${g},${b}) ch${ch}: PS ${want[ch]}，引擎 ${v}`);
    }
  }
  assert.deepEqual(saturationRGB(r, g, b, 0), [r, g, b]);
}

for (const g of [0, 17, 128, 200, 255]) {
  assert.deepEqual(vibranceRGB(g, g, g, 100).map(Math.round), [g, g, g]);
  assert.deepEqual(saturationRGB(g, g, g, -100).map(Math.round), [g, g, g]);

}



const LEVEL_CKPTS = [[20, [239, 223, 128], [241, 222, 91]], [20, [64, 191, 255], [0, 195, 255]], [20, [191, 96, 32], [200, 86, 0]], [40, [239, 223, 128], [243, 221, 0]], [40, [64, 191, 255], [0, 200, 255]], [40, [191, 96, 32], [209, 75, 0]], [60, [239, 223, 128], [245, 220, 0]], [60, [64, 191, 255], [0, 204, 255]], [60, [191, 96, 32], [217, 61, 0]], [80, [239, 223, 128], [248, 219, 0]], [80, [64, 191, 255], [0, 208, 255]], [80, [191, 96, 32], [225, 43, 0]]];
for (const [lvl, c, want] of LEVEL_CKPTS) {
  const got = saturationRGB(c[0], c[1], c[2], lvl).map(Math.round);
  for (let ch = 0; ch < 3; ch++)

    assert.ok(Math.abs(got[ch] - want[ch]) <= 4, `Strt +${lvl} (${c}) ch${ch}: PS ${want[ch]}，引擎 ${got[ch]}`);
}
console.log('✓ vibA = PS 实测 RGB 表（vibrance ±100/半强度、Strt ±100、灰色恒等）');

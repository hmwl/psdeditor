import assert from 'node:assert/strict';
import { blendPixelRGB, blendSeparableChannel, createSurface, drawLayer } from '../../core/compose.js';





const hMix = (b, s) => (blendSeparableChannel('hMix', b / 255, s / 255) > 0.5 ? 255 : 0);
assert.equal(hMix(120, 135), 0, '255 边界、s≥128 → 黑');
assert.equal(hMix(204, 51), 255, '255 边界、s<128 → 白');
assert.equal(hMix(0, 0), 0);
assert.equal(hMix(127, 128), 0);
assert.equal(hMix(128, 128), 255);
assert.equal(hMix(200, 54), 0, '和为 254 → 黑');
assert.equal(hMix(200, 200), 255);


{
  const out = blendSeparableChannel('sLit', 16 / 255, 226 / 255) * 255;
  assert.ok(Math.abs(out - 44) <= 1.5, `柔光暗部应接近 PS 的 44，得到 ${out}`);
}


assert.equal(blendSeparableChannel('fdiv', 0, 0), 0);
assert.equal(blendSeparableChannel('fdiv', 0.5, 0), 1);
assert.ok(Math.abs(blendSeparableChannel('fdiv', 0.25, 0.5) - 0.5) < 1e-9);


{
  const cb = [204, 201, 204], cs = [230, 190, 186];
  assert.deepEqual(blendPixelRGB('dkCl', cb, cs).map(Math.round), cb, '深色：8 位亮度打平取底色');
  const lb = [204, 204, 204], ls = [230, 193, 193];
  assert.deepEqual(blendPixelRGB('lgCl', lb, ls).map(Math.round), lb, '浅色：8 位亮度打平取底色');
  assert.deepEqual(blendPixelRGB('dkCl', [100, 100, 100], [200, 200, 200]).map(Math.round), [100, 100, 100]);
  assert.deepEqual(blendPixelRGB('lgCl', [100, 100, 100], [200, 200, 200]).map(Math.round), [200, 200, 200]);
}

console.log('✓ 混合模式边界：实色混合/柔光/划分/深浅色的 PS 规则与 8 位亮度量化');


{
  const run = (mode, alpha, cs) => {
    const dst = createSurface(1, 1);
    dst.data.set([100, 100, 100, 255]);
    drawLayer(dst, { width: 1, height: 1, data: Uint8Array.of(cs, cs, cs, alpha) }, 0, 0, { blendMode: mode });
    return dst.data[0];
  };
  const a = 51 / 255;
  const near = (got, want) => Math.abs(got - want) <= 1;
  assert.ok(near(run('diff', 51, 200), Math.round(Math.abs(100 - a * 200))), 'diff 半透明');
  assert.ok(near(run('div ', 51, 200), Math.round(100 / (1 - a * 200 / 255))), 'divide 半透明');
  assert.ok(near(run('idiv', 51, 200), Math.round((1 - (1 - 100 / 255) / (a * 200 / 255 + 1 - a)) * 255)), 'color burn 半透明');
  assert.equal(run('diff', 255, 200), 100, '不透明时 diff 为标准公式');
  console.log('✓ 半透明源的 diff/divide/color-burn 采用 PS 的预乘规则');
}




{
  const { parsePsdRaster, compositeAll } = await import('../../core/app.js');
  const { writePsd } = await import('../../core/psd-write.js');
  const { applyEdits } = await import('../../core/psd-edit.js');
  const W = 16, H = 8;
  const base = new Uint8Array(W * H * 4), over = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    base[i] = 200; base[i + 1] = 100; base[i + 2] = 50; base[i + 3] = x < W * 0.6 ? 255 : 0;
    over[i] = 40; over[i + 1] = 160; over[i + 2] = 220; over[i + 3] = Math.round(255 * y / (H - 1));
  }
  const psd = writePsd({ width: W, height: H, layers: [
    { name: 'base', bounds: { left: 0, top: 0, right: W, bottom: H }, rgba: base },
    { name: 'over', bounds: { left: 0, top: 0, right: W, bottom: H }, rgba: over },
  ], composite: over });
  for (const mode of ['norm', 'mul ', 'sLit', 'diff', 'hue ']) {
    const buf = applyEdits(psd, [{ op: 'setLayerProps', index: 1, blendKey: mode, clipping: true }]).buffer;
    const doc = await parsePsdRaster(buf);
    const out = compositeAll(doc, W, H, new Map()).data;
    for (let y = 0; y < H; y++) {
      const right = (y * W + (W - 1)) * 4, left = (y * W + 1) * 4;
      assert.equal(out[right + 3], 0, `${mode}: 右侧剪贴区域应透明`);
      assert.equal(out[left + 3], 255, `${mode}: 左侧剪贴区域应不透明`);
    }
  }
  console.log('✓ 剪贴蒙版 + 半透明叠加 + 部分透明底色：剪贴区域 alpha 语义正确');
}



{
  const run = (adjustment) => {
    const dst = createSurface(1, 1);
    dst.data.set([100, 100, 100, 255]);
    drawLayer(dst, { width: 1, height: 1, data: Uint8Array.of(200, 200, 200, 255) }, 0, 0,
      { blendMode: 'diff', opacity: 0.2, adjustment });
    return dst.data[0];
  };
  assert.equal(run(true), 100, '调整层 diff：标准 source-over');
  assert.equal(run(false), 60, '像素层 diff：PS 预乘规则');
  console.log('✓ 调整层与像素层的 Difference 不透明度语义区分正确');
}

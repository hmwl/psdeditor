import assert from 'node:assert/strict';
import { applyAdjustment } from '../../core/adjust.js';
import { writePsd } from '../../core/psd-write.js';
import { applyEdits } from '../../core/psd-edit.js';
import { parsePsdRaster } from '../../core/psd-raster.js';
import { adjustmentRenderParams } from '../../core/compose.js';







const ramp = new Uint8Array(256 * 4);
for (let g = 0; g < 256; g++) { ramp[g * 4] = ramp[g * 4 + 1] = ramp[g * 4 + 2] = g; ramp[g * 4 + 3] = 255; }
const bc = (v) => applyAdjustment(ramp, 256, 1, { type: 'brightnessContrast', useLegacy: false, ...v });
const at = (out, g) => out[g * 4];


{
  const o = bc({ brightness: 20, contrast: 0 });
  assert.equal(at(o, 16), 18);
  assert.equal(at(o, 64), 73);
  assert.equal(at(o, 128), 145);
  assert.equal(at(o, 224), 238);
  assert.equal(at(o, 0), 0);
  assert.equal(at(o, 255), 255);
}

{
  const o = bc({ brightness: 0, contrast: 50 });
  assert.equal(at(o, 64), 52);
  assert.equal(at(o, 128), 128);
  assert.equal(at(o, 192), 204);
  const o2 = bc({ brightness: 0, contrast: -24 });
  assert.equal(at(o2, 64), 70);
  assert.equal(at(o2, 192), 186);
}

{
  const o = bc({ brightness: 20, contrast: 20 });
  assert.ok(Math.abs(at(o, 128) - 148) <= 1);
  assert.ok(Math.abs(at(o, 192) - 217) <= 1);
  assert.ok(Math.abs(at(o, 64) - 68) <= 1);
}

{
  const o = bc({ brightness: 20, contrast: 20 });
  assert.equal(o[128 * 4], o[128 * 4 + 1]);
  assert.equal(o[128 * 4 + 1], o[128 * 4 + 2]);
}

{
  const o = applyAdjustment(ramp, 256, 1, { type: 'brightnessContrast', brightness: 10, contrast: 0, useLegacy: true });
  assert.equal(at(o, 128), 138);
}

{
  const base = writePsd({ width: 4, height: 4, layers: [{ name: 'b', bounds: { left: 0, top: 0, right: 4, bottom: 4 }, rgba: new Uint8Array(64).fill(128) }], composite: new Uint8Array(64).fill(128) });
  const bytes = applyEdits(base, [{ op: 'addAdjustmentLayer', kind: 'brightnessContrast', values: { brightness: 20, contrast: 20, useLegacy: false } }]).buffer;
  const u8 = new Uint8Array(bytes);
  const doc = await parsePsdRaster(u8.buffer, {});
  const adj = doc.layers.find((l) => l.adjustment);
  assert.equal(adj.adjustment.key, 'CgEd', '解析选 CgEd 而不是 brit');
  assert.equal(adj.adjustment.params.desc.Brgh, 20);
  assert.equal(adj.adjustment.params.desc.Cntr, 20);
  assert.equal(adj.adjustment.params.desc.useLegacy, false);
}



{
  const params = adjustmentRenderParams({ key: 'CgEd', params: { desc: {
    Vrsn: 1, Brgh: 0, Cntr: 0, brightnessExposure: 1, brightnessMode: { __enumType: 'brightnessModeType', value: 'brightnessModeLight' },
  } } });
  assert.equal(params, null, 'Light 层返回 null（UI 告警），不能冒充亮度/对比度');
}



{
  const base = writePsd({ width: 8, height: 8, layers: [{ name: 'bg', bounds: { left: 0, top: 0, right: 8, bottom: 8 }, rgba: new Uint8Array(8 * 8 * 4).fill(255) }], composite: new Uint8Array(8 * 8 * 4).fill(255) });
  const bytes = applyEdits(base, [{ op: 'addAdjustmentLayer', kind: 'brightnessContrast', name: 'light', values: { mode: 'light', exposure: 2, highlights: 10, shadows: -20, whites: 5, blacks: -5 } }]).buffer;
  const doc = await parsePsdRaster(bytes, { strictChannels: false });
  const adj = doc.layers.find((l) => l.adjustment);
  assert.equal(adj.adjustment.key, 'CgEd');
  const d = adj.adjustment.params.desc;
  assert.equal(d.brightnessExposure, 2);
  assert.equal(d.brightnessMode.value, 'brightnessModeLight');
  assert.equal(d.brightnessHighlights, 10);
  assert.equal(d.brightnessShadows, -20);
  assert.equal(adjustmentRenderParams(adj.adjustment), null, 'Light 渲染仍未接入（PS 曝光是高光滚降色调曲线，非逐通道增益）');
}

console.log('✓ 亮度/对比度新式：实测曲线、先亮后对比、CgEd 优先（PS 灰阶实拍）');

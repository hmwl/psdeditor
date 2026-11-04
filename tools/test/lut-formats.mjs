

import assert from 'node:assert/strict';
import { parseCube, parse3dl, parseLook, parseLut, applyLutRGBA } from '../../core/lut.js';

const near = (a, b, what, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${what}：${a} ≠ ${b}`);


{
  const lines = ['TITLE "id"', 'LUT_3D_SIZE 2', 'DOMAIN_MIN 0 0 0', 'DOMAIN_MAX 1 1 1'];
  for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) lines.push([r, g, b].join(' '));
  const L = parseCube(lines.join('\n'));
  assert.equal(L.kind, '3d');
  assert.equal(L.size, 2);
  assert.deepEqual([...L.data.slice(0, 3)], [0, 0, 0], '.cube 首节点');
  assert.deepEqual([...L.data.slice(3, 6)], [1, 0, 0], '.cube R 最快');
  assert.deepEqual([...L.data.slice(-3)], [1, 1, 1], '.cube 末节点');
}



{
  const M = 1023, rows = [];
  for (let r = 0; r < 2; r++) for (let g = 0; g < 2; g++) for (let b = 0; b < 2; b++) rows.push([(1 - r) * M, (1 - g) * M, (1 - b) * M].join(' '));
  const L = parse3dl([`0 ${M}`, ...rows].join('\n'));
  assert.equal(L.size, 2);
  assert.equal(L.format, '3dl');
  const out = applyLutRGBA(new Uint8ClampedArray([255, 0, 0, 255]), L, { interp: 'tetrahedral' });
  assert.deepEqual([...out.slice(0, 3)], [0, 255, 255], '.3dl 反相：纯红 → 青（轴序正确）');
  const out2 = applyLutRGBA(new Uint8ClampedArray([0, 0, 255, 255]), L, { interp: 'tetrahedral' });
  assert.deepEqual([...out2.slice(0, 3)], [255, 255, 0], '.3dl 反相：纯蓝 → 黄');
}


{
  const hexOf = (vals) => {
    const buf = new ArrayBuffer(vals.length * 4), dv = new DataView(buf);
    vals.forEach((v, i) => dv.setFloat32(i * 4, v, true));
    return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
  };
  const vals = [];
  for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) vals.push(1 - r, 1 - g, 1 - b);
  const xml = `<look><size>2</size><data>${hexOf(vals)}</data></look>`;
  const L = parseLook(xml);
  assert.equal(L.size, 2);
  assert.equal(L.format, 'look');
  const out = applyLutRGBA(new Uint8ClampedArray([255, 0, 0, 255]), L, { interp: 'tetrahedral' });
  assert.deepEqual([...out.slice(0, 3)], [0, 255, 255], '.look 反相：纯红 → 青');
}


{
  const cube = Buffer.from('LUT_3D_SIZE 2\n0 0 0\n1 0 0\n0 1 0\n1 1 0\n0 0 1\n1 0 1\n0 1 1\n1 1 1\n');
  const L = parseLut(cube, 'probe.cube');
  assert.equal(L.format, 'cube');
  const out = applyLutRGBA(new Uint8ClampedArray([255, 0, 0, 255]), L, { interp: 'tetrahedral' });
  assert.deepEqual([...out.slice(0, 3)], [255, 0, 0], '恒等 LUT 不应改变颜色');
}

console.log('✓ 3D LUT 文本格式：.cube / .3dl / .look 解析（含轴序与归一）与应用');




{
  const { applyEdits } = await import('../../core/psd-edit.js');
  const { parsePsdRaster } = await import('../../core/psd-raster.js');
  const { parseIcc } = await import('../../core/icc.js');
  const { createPsd } = await import('../../core/psd-new.js');
  const src = createPsd({ width: 2, height: 2 });
  const cube = Buffer.from('LUT_3D_SIZE 2\n0 0 0\n0 0 1\n0 1 0\n0 1 1\n1 0 0\n1 0 1\n1 1 0\n1 1 1\n');
  const out = applyEdits(src, [
    { op: 'addAdjustmentLayer', kind: 'colorLookup', values: { lookupType: '3DLUT', lutFormat: 'LUTFormatCUBE', name: 'probe.cube', dither: true, lutData: new Uint8Array(cube) } },
  ]);
  const buf = Buffer.from(out.buffer || out);
  const doc = await parsePsdRaster(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length), { strictChannels: false });
  const p = doc.layers.find((l) => l.adjustment && l.adjustment.key === 'clrL').adjustment.params;
  assert.deepEqual([...(p._tail || [])], [0, 0], 'clrL 块尾必须有 2 字节补零（否则 PS 判不兼容）');
  assert.ok(p.desc.profile instanceof Uint8Array, 'clrL 必须写 profile（PS 靠它渲染）');
  const P = parseIcc(p.desc.profile);
  assert.equal(P.deviceClass, 'link', 'profile 必须是设备链接剖析');
  const ev = P.link.eval, ref = [0, 0, 1].map((v) => v / 1);
  const got = ev([1, 0, 0], new Float64Array(3));
  for (let c = 0; c < 3; c++) near(got[c], ref[c], 'clrL 的 ICC 与 LUT 表一致', 0.01);
  console.log('✓ clrL 写回：profile=ICC 设备链接 + 块尾补零（PS 2026 实测生效）');
}

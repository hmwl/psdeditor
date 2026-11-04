import { fileURLToPath } from 'node:url';






import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { parsePsdRaster } = await import(ROOT + '/core/psd-raster.js');
const { applyEdits } = await import(ROOT + '/core/psd-edit.js');
const { compositeGray, grayCompositeRGBA, GRAY_ADJ_OK, GRAY_ADJ_IGNORED } = await import(ROOT + '/core/gray-compose.js');
const { compositeAll } = await import(ROOT + '/core/compose.js');

const read = n => {
  const b = fs.readFileSync(path.join(ROOT, 'corpus/real', n));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.length);
};
const edit = (buf, ops) => applyEdits(buf, ops).buffer;
const px = (surf, x = 0, y = 0) => {
  const i = (y * surf.width + x) * 4;
  return [...surf.data.slice(i, i + 4)];
};
const near = (got, want, tol, what) => {
  for (let c = 0; c < 4; c++) assert.ok(Math.abs(got[c] - want[c]) <= tol, `${what}：得到 ${got.join(',')}，期望 ${want.join(',')}（容差 ${tol}）`);
};

const assertGray = (surf, what) => {
  for (let i = 0; i < surf.data.length; i += 4)
    assert.ok(surf.data[i] === surf.data[i + 1] && surf.data[i + 1] === surf.data[i + 2], `${what}：第 ${i / 4} 像素带色度 (${surf.data[i]},${surf.data[i + 1]},${surf.data[i + 2]})`);
};

const diffPct = (a, b) => {
  let bad = 0, n = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    n++;
    if (Math.abs(a.data[i] - b.data[i]) > 8) bad++;
  }
  return { pct: bad / n * 100 };
};
const BASE = 'probe-mode-grayscale.psd';
const parse = async (buf, o = {}) => parsePsdRaster(buf, { strictChannels: false, keepNativePlanes: true, ...o });
const compose = async (buf) => {
  const doc = await parse(buf);
  const nat = compositeGray(doc);
  assert.equal(nat.supported, true, '灰度原生合成应支持：' + JSON.stringify(nat.reasons || []));
  return { native: grayCompositeRGBA(nat), fallback: compositeAll(await parse(buf), doc.width, doc.height, new Map()), doc };
};



const withRamp = buf => edit(buf, [
  { op: 'createLayer', name: 'ramp' },
  { op: 'replaceLayerPixels', index: 3,
    rgba: { data: rampRGBA(200, 200), width: 200, height: 200 }, bounds: { top: 0, left: 0, bottom: 200, right: 200 } },
]);
function rampRGBA(w, h) {
  const d = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, v = Math.round(x * 255 / (w - 1));
    d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
  }
  return Array.from(d);
}


{
  const { native, fallback } = await compose(read(BASE));
  assertGray(native, '基线原生渲染');
  const d = diffPct(native, fallback);
  assert.ok(d.pct === 0, `基线：原生与回退应逐像素一致（差 >8 占比 ${d.pct}%）`);
}





{
  const EXEC = [
    ['invert', {}],
    ['brightnessContrast', { values: { brightness: 40, contrast: 25 } }],
    ['posterize', { values: { levels: 4 } }],
    ['threshold', { values: { level: 128 } }],
  ];
  for (const [kind, values] of EXEC) {
    const buf = edit(withRamp(read(BASE)), [{ op: 'addAdjustmentLayer', kind, ...values }]);
    const { native, fallback } = await compose(buf);
    assertGray(native, `${kind} 原生渲染`);
    const d = diffPct(native, fallback);
    assert.ok(d.pct <= 0.5, `${kind}：原生与回退差 >8 占比 ${d.pct.toFixed(2)}% 应 ≤0.5%`);
  }
  const IGNORED = [
    ['curves', { values: { channels: { rgb: [[0, 0], [128, 180], [255, 255]] } } }],
    ['levels', { values: { shadowInput: 30, highlightInput: 220, gamma: 1.4, shadowOutput: 10, highlightOutput: 240 } }],
  ];
  const base = await compose(withRamp(read(BASE)));
  for (const [kind, values] of IGNORED) {
    const buf = edit(withRamp(read(BASE)), [{ op: 'addAdjustmentLayer', kind, ...values }]);
    const { native } = await compose(buf);
    assertGray(native, `${kind} 原生渲染（忽略）`);
    const d = diffPct(native, base.native);
    assert.ok(d.pct === 0, `${kind} 应被原生忽略（PS 真值：栅格化恒等）：差 >8 占比 ${d.pct.toFixed(2)}%`);
  }
}


{
  const buf = edit(withRamp(read(BASE)), [{ op: 'addAdjustmentLayer', kind: 'gradientMap', values: { stops: [[0, 255, 180, 80], [4096, 0, 60, 160]] } }]);
  const { native, fallback } = await compose(buf);
  assertGray(native, '渐变映射（彩色色标）原生渲染');
  const isColored = surf => {
    for (let i = 0; i < surf.data.length; i += 4)
      if (surf.data[i] !== surf.data[i + 1] || surf.data[i + 1] !== surf.data[i + 2]) return true;
    return false;
  };
  assert.ok(isColored(fallback), '对照：回退路（旧行为）确实给灰文档上色 —— 证明本修复的必要性');

  const g0 = px(native, 0, 0)[0], g255 = px(native, 199, 0)[0];
  assert.notEqual(g0, g255, '渐变映射两端应有区分度');
  assert.ok(Math.abs(g0 - 255) > 8 && Math.abs(g255 - 0) > 8, `两端不是恒等映射（得到 ${g0}/${g255}，恒等会是 0/255 折返）`);



  assert.ok(g0 > 150 && g255 < 100, `两端灰度走向应一暖一冷（得到 ${g0}/${g255}）`);
}


{
  const base = await compose(withRamp(read(BASE)));
  for (const [kind, values] of [
    ['photoFilter', { values: { color: [255, 180, 80], density: 40, preserveLuminosity: true } }],
    ['vibrance', { values: { vibrance: 60 } }],
    ['blackWhite', { values: { red: 60, yellow: 40, green: 50, cyan: 40, blue: 30, magenta: 70, useTint: true, tintColor: [255, 180, 80] } }],
    ['channelMixer', { values: { red: { red: 120, green: 0, blue: 0, constant: 0 }, green: { red: 0, green: 100, blue: 0, constant: 0 }, blue: { red: 0, green: 0, blue: 100, constant: 0 } } }],
    ['colorBalance', { values: { midtones: [20, -10, 0], preserveLuminosity: true } }],
    ['selectiveColor', { values: { method: 0, plates: [[-30, 20, 0, 10], [15, 0, -25, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [10, -10, 10, 0], [0, 20, -20, 5], [-10, -10, -10, 30]] } }],
    ['hueSaturation', { values: { hue: 30, saturation: 20, lightness: 10 } }],
    ['exposure', { values: { exposure: 0.6, offset: 0.02, gamma: 1 } }],
  ]) {
    const buf = edit(withRamp(read(BASE)), [{ op: 'addAdjustmentLayer', kind, ...values }]);
    const { native } = await compose(buf);
    assertGray(native, `${kind}（忽略）`);
    const d = diffPct(native, base.native);
    assert.ok(d.pct === 0, `${kind} 应被原生忽略（渲成恒等）：差 >8 占比 ${d.pct.toFixed(2)}%`);
  }
}


{
  const buf = edit(withRamp(read(BASE)), [{ op: 'addFillLayer', kind: 'solid', color: [128, 128, 128], name: '灰填充' }]);
  const { native, doc } = await compose(buf);
  assertGray(native, '纯色填充');

  const v = px(native, 0, 0)[0];
  assert.ok(Math.abs(v - 92) <= 4, `纯色填充中灰的剖面存储值（NTSC 恒等会是 128）：得到 ${v}，期望 92±4`);
  const fillLayer = doc.layers.find(l => l.fill);
  assert.ok(fillLayer, '写入器在灰度文档建出了填充层');
  assert.equal(fillLayer.fill.params.desc['Clr '].__classID, 'Grsc', '灰度文档的纯色填充写 Grsc 描述符');
}
{
  const buf = edit(withRamp(read(BASE)), [
    { op: 'addFillLayer', kind: 'gradient', name: '灰渐变',
      gradient: { type: 'linear', angle: 0, stops: [{ color: [255, 180, 80], location: 0 }, { color: [0, 60, 160], location: 1 }] } },
  ]);
  const { native, doc } = await compose(buf);
  assertGray(native, '渐变填充（彩色色标 → 灰）');
  const fillLayer = doc.layers.find(l => l.fill);
  assert.equal(fillLayer.fill.params.desc.Grad.Clrs[0]['Clr '].__classID, 'Grsc', '灰度渐变的色标写 Grsc');


  const g0 = px(native, 0, 0)[0], g255 = px(native, 199, 0)[0];
  assert.ok(Math.abs(g0 - g255) > 8, `渐变填充两端应有区分度（${g0}/${g255}）`);
  assert.ok(Math.abs(g0 - 173) <= 6, `渐变填充暖端 = 色标剖面灰度（得到 ${g0}，≈173）`);
  assert.ok(Math.abs(g255 - 41) <= 6, `渐变填充冷端 = 色标剖面灰度（得到 ${g255}，≈41）`);
}


{
  const doc = await parse(read(BASE));
  doc.layers[doc.layers.length - 1].effects = { dropShadow: {} };
  const nat = compositeGray(doc);
  assert.equal(nat.supported, false, '带图层样式应拒绝');
  assert.ok((nat.reasons || []).some(r => r.includes('效果')), '拒绝理由要说明效果未接入');
}


{
  const ALL = new Set(['expA', 'nvrt', 'post', 'thrs', 'brit', 'CgEd', 'levl', 'curv', 'hue2', 'mixr', 'blnc', 'blwh', 'vibA', 'phfl', 'selc', 'grdm', 'clrL']);
  for (const k of GRAY_ADJ_OK) assert.ok(!GRAY_ADJ_IGNORED.has(k), `${k} 不能同时在 OK 与 IGNORED`);
  for (const k of [...GRAY_ADJ_OK, ...GRAY_ADJ_IGNORED]) assert.ok(ALL.has(k), `${k} 不在灰度调整键全集里（拼错？）`);
  for (const k of ALL) assert.ok(GRAY_ADJ_OK.has(k) || GRAY_ADJ_IGNORED.has(k), `${k} 既没接入也没声明忽略 —— 会整档回退（C1 型裂缝）`);
}

console.log('gray-compose ✓ 灰度原生合成（基线/调整族/渐变映射/忽略族/填充层/守卫）');

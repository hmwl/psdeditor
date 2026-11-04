import { fileURLToPath } from 'node:url';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadPlaywright, WEBGPU_ARGS } from './pw.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const buf = fs.readFileSync(path.join(ROOT, 'corpus/real/probe-lab-ramps.psd'));
const bufInv = fs.readFileSync(path.join(ROOT, 'corpus/real/probe-lab-invmaskop.psd'));
const PW = await loadPlaywright();
if (!PW) throw new Error('Playwright required');
const browser = await PW.chromium.launch({
  executablePath: process.env.CHROMIUM || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: WEBGPU_ARGS,
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + (e.stack || e.message).split('\n')[0]));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
  await page.goto(`http://127.0.0.1:${process.argv[2] || 8787}/editor`);
  await page.waitForFunction(() => window.__psd_editor?.paint, null, { timeout: 60000 });
  await page.setInputFiles('#file', { name: 'lab-preview.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: buf });
  await page.waitForFunction(() => {
    const d = window.__psd_editor.state.doc;
    return d && d.mode === 9 && d.layers?.[0] && d.layers[0].nativePlanes;
  }, null, { timeout: 60000 });
  const out = await page.evaluate(() => {
    const A = window.__psd_editor, d = A.state.doc, W = A.state.docW;
    const data = A.compositeRGBA();
    const px = (x, y) => [...data.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
    return { mode: d.mode, depth: d.depth, native: !!d.layers[0].nativePlanes?.[0],
      samples: [[0, 0], [100, 80], [200, 80], [255, 159], [10, 150]].map(([x, y]) => px(x, y)) };
  });
  console.log(JSON.stringify(out));
  assert.equal(out.mode, 9);
  assert.equal(out.native, true, 'Lab 文档必须保留原生平面');
  const want = [[255, 255, 255], [255, 250, 179], [255, 243, 71], [39, 28, 26], [250, 250, 250]];
  out.samples.forEach((got, i) => {
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(got[c] - want[i][c]) <= 2, `采样 ${i} 通道 ${c}: ${got[c]} vs PS ${want[i][c]}`);
  });

  const blendOpts = await page.evaluate(() => {
    const s = document.querySelector('#hdrBlend');
    return s ? [...s.options].map(o => o.value) : null;
  });
  assert.ok(blendOpts && blendOpts.length > 0, '顶部混合模式下拉应有选项');
  for (const k of ['dark', 'lite', 'diff', 'div ', 'smud', 'idiv', 'fsub', 'fdiv'])
    assert.ok(!blendOpts.includes(k), `Lab 下拉不应包含被禁用的混合模式 ${JSON.stringify(k)}`);
  assert.deepEqual(errors, [], '不应有页面错误');
  console.log('✓ Lab 原生预览与 PS 基线一致（5 个采样点）');


  const edited = await page.evaluate(async () => {
    const A = window.__psd_editor;
    A.selectLayers([1]);
    A.selectTool('brush');
    A.paint.setColors([255, 0, 0]);
    await A.paint.stroke([{ x: 20, y: 20 }, { x: 120, y: 20 }], { size: 40, hardness: 1, opacity: 1 });
    await new Promise(r => setTimeout(r, 400));
    const W = A.state.docW, data = A.compositeRGBA();
    const px = (x, y) => [...data.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
    return { painted: px(70, 20), untouched: px(200, 80), hasPaint: Object.keys(A.paint.pixelPaint).length > 0 };
  });
  console.log(JSON.stringify(edited));
  assert.equal(edited.hasPaint, true, '画笔必须在 layer 1 上产生像素编辑');
  assert.ok(edited.painted[0] > 180 && edited.painted[1] < 90 && edited.painted[2] < 90,
    `编辑后合成必须显示红色笔画：${edited.painted}`);
  for (let c = 0; c < 3; c++) assert.ok(Math.abs(edited.untouched[c] - [255, 243, 71][c]) <= 3,
    `未编辑区域保持 PS 基线：${edited.untouched[c]} vs ${[255, 243, 71][c]}`);
  const nativeAfter = await page.evaluate(async () => {
    const M = await import('/editor/app/30-render.js');
    const n = M.nativeLabPreview();
    const A = window.__psd_editor, st = A.state;
    return { supported: !!n?.supported, reasons: n?.reasons || null,
      flags: { li: st.li, mask: Object.keys(A.paint.maskPaint || {}), ops: Object.fromEntries(Object.entries(st.layerOps || {}).map(([k, v]) => [k, v.map(o => o.op)])), soEdits: Object.keys(st.soEdits || {}).length, soBaked: Object.keys(st.soBaked || {}).length, soRepl: Object.keys(st.soRepl || {}).length },
      pp: Object.values(A.paint.pixelPaint).map(p => ({ clean: p.clean, w: p.w, h: p.h, left: p.left, top: p.top, sparse: !!p.sparse })) };
  });
  console.log(JSON.stringify(nativeAfter));
  assert.equal(nativeAfter.supported, true, '提交后的画笔层应派生原生 Lab 平面继续原生合成：' + JSON.stringify(nativeAfter.reasons));
  console.log('✓ 编辑后仍原生 Lab：笔画可见、未编辑区不变');


  await page.setInputFiles('#file', { name: 'lab-inv.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: bufInv });
  await page.waitForFunction(() => { const d = window.__psd_editor.state.doc; return d && d.mode === 9 && d.layers.length === 3; }, null, { timeout: 60000 });
  const adv = await page.evaluate(async () => {
    const A = window.__psd_editor;
    A.selectLayers([0]);
    await A.actions.run('layer.new');
    A.selectTool('brush'); A.paint.setColors([255, 0, 0]);
    await A.paint.stroke([{ x: 20, y: 30 }, { x: 240, y: 30 }], { size: 30, hardness: 1, opacity: 1 });
    const M = await import('/editor/app/30-render.js');
    const n = M.nativeLabPreview();
    const W = A.state.docW, data = A.compositeRGBA();
    const px = (x, y) => [...data.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
    return { supported: !!n?.supported, reasons: n?.reasons || null, left: px(70, 30), right: px(200, 30), layers: A.state.doc.layers.length };
  });
  console.log(JSON.stringify(adv));
  assert.equal(adv.supported, true, '含调整层时涂抹后仍应原生 Lab：' + JSON.stringify(adv.reasons));
  assert.ok(adv.right[0] > 200 && adv.right[1] < 80, `蒙版外应保持红色笔画：${adv.right}`);
  assert.ok(adv.left[0] < 200 && adv.left[1] > 120 && adv.left[2] > 120, `蒙版内笔画应被反相调整：${adv.left}`);
  console.log('✓ 调整层 + 涂抹：原生合成正确（左半被反相、右半保持原色）');

  for (const [file, nLayers, want] of [
    ['lab-group-iso-inv', 6, [[129,130,126],[129,127,99],[76,91,124],[138,144,144]]],
    ['lab-group-mask-op', 5, [[86,88,91],[83,90,109],[255,243,71],[43,34,32]]],
  ]) {
    const gbuf = fs.readFileSync(path.join(ROOT, 'tools/ps-probe/reverse/out', file + '.psd'));
    await page.setInputFiles('#file', { name: file + '.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: gbuf });
    await page.waitForFunction(n => { const d = window.__psd_editor.state.doc; return d && d.mode === 9 && d.layers.length === n && d.layers.some(l => l.group); }, nLayers, { timeout: 60000 });
    const got = await page.evaluate(() => {
      const A = window.__psd_editor, W = A.state.docW, data = A.compositeRGBA();
      const px = (x, y) => [...data.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
      return [[20,80],[120,80],[200,80],[250,150]].map(([x,y]) => px(x,y));
    });
    got.forEach((g, i) => { for (let c = 0; c < 3; c++) assert.ok(Math.abs(g[c] - want[i][c]) <= 8, `${file} 采样 ${i} 通道 ${c}: ${g[c]} vs PS ${want[i][c]}`); });
    console.log('✓ ' + file + '：组语义画布与 PS 基线一致');
  }

  const fbuf = fs.readFileSync(path.join(ROOT, 'tools/ps-probe/reverse/out/lab-mask-feather.psd'));
  await page.setInputFiles('#file', { name: 'lab-mask-feather.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: fbuf });
  await page.waitForFunction(() => { const d = window.__psd_editor.state.doc; return d && d.mode === 9 && d.layers.length === 3 && d.layers[2].mask; }, null, { timeout: 60000 });
  const featherGot = await page.evaluate(() => {
    const A = window.__psd_editor, W = A.state.docW, data = A.compositeRGBA();
    const px = (x, y) => [...data.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
    return [[100,80],[125,80],[130,80],[135,80],[200,80]].map(([x,y]) => px(x,y));
  });
  const featherWant = [[160,160,160],[192,188,160],[211,205,158],[229,220,154],[255,243,71]];
  featherGot.forEach((g,i)=>{for(let c=0;c<3;c++)assert.ok(Math.abs(g[c]-featherWant[i][c])<=8,`羽化采样 ${i} 通道 ${c}: ${g[c]} vs PS ${featherWant[i][c]}`);});
  console.log('✓ lab-mask-feather：羽化画布与 PS 基线一致');

  const gopBuf = fs.readFileSync(path.join(ROOT, 'tools/ps-probe/reverse/out/lab-group-mask-feather-op.psd'));
  await page.setInputFiles('#file', { name: 'lab-group-mask-feather-op.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: gopBuf });
  await page.waitForFunction(() => { const d = window.__psd_editor.state.doc; return d && d.mode === 9 && d.layers.length === 5 && d.layers.some(l => l.group && l.group.type === 1); }, null, { timeout: 60000 });
  const gopGot = await page.evaluate(() => {
    const A = window.__psd_editor, W = A.state.docW, data = A.compositeRGBA();
    const px = (x, y) => [...data.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
    return [[100,80],[125,80],[130,80],[140,80],[200,80]].map(([x,y]) => px(x,y));
  });
  const gopWant = [[85,89,106],[141,139,126],[172,168,135],[232,222,139],[255,243,71]];
  gopGot.forEach((g,i)=>{for(let c=0;c<3;c++)assert.ok(Math.abs(g[c]-gopWant[i][c])<=8,`组羽化采样 ${i} 通道 ${c}: ${g[c]} vs PS ${gopWant[i][c]}`);});
  console.log('✓ lab-group-mask-feather-op：组羽化/不透明度画布与 PS 基线一致');
} finally {
  await browser.close();
}

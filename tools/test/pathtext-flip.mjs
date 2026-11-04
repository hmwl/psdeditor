import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildTxt2ForText } from '../../core/txt2-patch.js';
import { parseEngineData } from '../../core/engine-data.js';
import { parseTxt2Frames, readTextOnPath, buildTextOnPathDesc, txt2FrameFor, txt2FrameGeomFlip,
  reverseSub, flipPathRange, subSegments, segmentsToFrame, layoutPathText,
  pathTextMarkers, pathTextVisualMarkers } from '../../core/text-path.js';
import { parseLayerTree, readGlobalBlock } from '../../core/psd-parse.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const samePoints = (a, b, label, eps = 1e-6) => {
  assert.equal(a.length, b.length, label + ' 点数');
  for (let i = 0; i < a.length; i += 2) {
    assert.ok(near(a[i], b[i], eps) && near(a[i + 1], b[i + 1], eps), `${label} 第 ${i / 2} 点 (${a[i]},${a[i + 1]}) ≠ (${b[i]},${b[i + 1]})`);
  }
};
const angNorm = a => { let x = a % (2 * Math.PI); if (x > Math.PI) x -= 2 * Math.PI; if (x < -Math.PI) x += 2 * Math.PI; return x; };
const revPairs = a => { const out = []; for (let i = a.length - 2; i >= 0; i -= 2) out.push(a[i], a[i + 1]); return out; };
const frameOf = payload => {
  const ed = parseEngineData(payload);
  const obj = ed['1']['1']['0'];
  return { ed, obj, frame: ed['0']['8']['0'][obj['1']['0'][0]['0']] };
};


const api = {
  measure: (t, run, scale = 1) => [...t].reduce((s, ch) => s + (run.fontSize || 12) * scale * (/[A-Z]/.test(ch) ? 0.72 : /[ ]/.test(ch) ? 0.3 : 0.55), 0),
  metrics: (run, scale = 1) => ({ ascent: (run.fontSize || 12) * scale * 0.8, descent: (run.fontSize || 12) * scale * 0.2 }),
};
const MODEL = { text: 'Flip me', runs: [{ from: 0, to: 7, fontSize: 20 }] };


const WAVE = { closed: false, knots: [
  { anchor: [10, 60], in: [10, 60], out: [43, 20] },
  { anchor: [110, 20], in: [77, 20], out: [143, 90] },
  { anchor: [210, 90], in: [177, 90], out: [243, 30] },
  { anchor: [310, 30], in: [277, 30], out: [310, 30] },
] };
const LOOP = { closed: true, knots: [
  { anchor: [50, 50], in: [50, 50], out: [150, 50] },
  { anchor: [150, 50], in: [150, 50], out: [150, 150] },
  { anchor: [150, 150], in: [150, 150], out: [50, 150] },
  { anchor: [50, 150], in: [50, 150], out: [50, 50] },
] };
const T = [2, 0, 0, 2, 15, 25];


{
  const r = reverseSub(WAVE);
  const fwd = subSegments(WAVE).map(s => s.flat()).flat();
  const bwd = subSegments(r).map(s => s.flat()).flat();
  assert.equal(r.closed, false);
  samePoints(bwd, revPairs(fwd), '开放路径反向 = 原段列点序倒放');
  assert.ok(near(bwd[0], fwd[fwd.length - 2]) && near(bwd[1], fwd[fwd.length - 1]), '反向路径从原终点起');
  const rc = reverseSub(LOOP);
  assert.equal(rc.closed, true);
  assert.deepEqual(rc.knots[0].anchor, LOOP.knots[0].anchor, '闭合路径首锚点不动');
  assert.equal(subSegments(rc).length, subSegments(LOOP).length, '段数不变');

  const cf = subSegments(LOOP).map(s => s.flat()).flat(), cb = subSegments(rc).map(s => s.flat()).flat();
  samePoints(cb, revPairs(cf), '闭合路径反向点序');
  console.log('✓ reverseSub：开放/闭合路径反向，闭合首锚点保持首位');
}


{
  assert.deepEqual(flipPathRange([1.48867, 3], 3), [0, 3 - 1.48867]);
  const w = flipPathRange([3.2, 1.1], 4);
  assert.ok(w[0] > w[1], '闭合绕圈镜像后仍是「终点 < 起点」');
  assert.deepEqual(w, [4 - 1.1, 4 - 3.2]);
  console.log('✓ flipPathRange：t → 段数 − t，绕圈约定镜像不变');
}


{
  const tp = { type: 2, sub: WAVE, range: [0.4, 2.2], flip: true };
  const f = txt2FrameFor(tp, T);
  assert.equal(f.flip, true);
  const payload = buildTxt2ForText(['Flip me\r'], [{ font: 'MyriadPro-Regular', fontSize: 20 }], [0], [f]);
  const { frame } = frameOf(payload);
  assert.deepEqual(frame['0']['2']['11'] && frame['0']['2']['11']['0'], true, 'Txt2 框 /2/11/0 = true（标志编码，含义=推断）');
  const back = parseTxt2Frames(payload)[0];
  assert.equal(back.type, 2);
  assert.equal(back.flip, true, '标志往返');
  assert.deepEqual(back.range, [0.4, 2.2]);
  samePoints(segmentsToFrame(subSegments(back.sub)), segmentsToFrame(subSegments(WAVE)), '标志编码几何原样往返');
  console.log('✓ 标志编码写→读：/2/11/0=true，flip 与几何往返一致');
}


{
  const tp = { type: 2, sub: WAVE, range: [0.4, 2.2], flip: true };
  const g = txt2FrameGeomFlip(tp, T);
  assert.equal(g.flip, false, '几何编码不写翻转标志');
  const payload = buildTxt2ForText(['Flip me\r'], [{ font: 'MyriadPro-Regular', fontSize: 20 }], [0], [g]);
  const { frame } = frameOf(payload);
  assert.equal(frame['0']['2']['11'], undefined, 'Txt2 框不写 /11（与 PS 原生未翻转路径框同形态）');
  const back = parseTxt2Frames(payload)[0];
  assert.equal(back.flip, false);
  samePoints(segmentsToFrame(subSegments(back.sub)), segmentsToFrame(subSegments(reverseSub(WAVE))), '读回 = 反向路径');
  assert.ok(near(back.range[0], 3 - 2.2) && near(back.range[1], 3 - 0.4), '读回 = 镜像参数');


  const L1 = layoutPathText(MODEL, api, tp);
  const L2 = layoutPathText(MODEL, api, { type: 2, sub: back.sub, range: back.range, flip: false });
  assert.equal(L1.overflow, L2.overflow, '溢出判定一致');
  const p1 = L1.lines[0].pieces, p2 = L2.lines[0].pieces;
  assert.equal(p1.length, p2.length, '片数一致');
  for (let k = 0; k < p1.length; k++) {
    assert.equal(p2[k].text, p1[k].text, `第 ${k} 片同一字形`);
    assert.ok(near(p1[k].at[0], p2[k].at[0], 1e-4) && near(p1[k].at[1], p2[k].at[1], 1e-4), `第 ${k} 片锚点全等`);
    assert.ok(Math.abs(angNorm(p1[k].rot - p2[k].rot)) < 1e-6, `第 ${k} 片角度全等`);
  }
  console.log(`✓ 几何编码写→读：不写 /11，读回反向路径 + 镜像参数；${p1.length} 片与标志编码逐片全等`);
}




{
  const base = { type: 2, sub: WAVE, range: [0.4, 2.2] };
  const Ln = layoutPathText(MODEL, api, { ...base, flip: false });
  const Lf = layoutPathText(MODEL, api, { ...base, flip: true });
  const total = Ln.path.total;
  assert.ok(near(Lf.path.s0, total - Ln.path.s1, 1e-6) && near(Lf.path.s1, total - Ln.path.s0, 1e-6), '翻转：弧长区间镜像');
  const pn = Ln.lines[0].pieces, pf = Lf.lines[0].pieces;
  assert.equal(pn.length, pf.length, '翻转前后片数一致');
  for (let k = 0; k < pn.length; k++) assert.equal(pf[k].text, pn[k].text, `第 ${k} 片同一字形`);

  const { arcTable } = await import('../../core/text-path.js');
  const A = arcTable(subSegments(WAVE));
  const atArc = s => { const p = A.at(A.tOfS(s)); return [p.x, p.y]; };
  const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  assert.ok(d(Lf.origin.o, atArc(Ln.path.s1)) < 1e-4, '翻转版起点 = 未翻版区间终点');
  assert.ok(d(Ln.origin.o, atArc(Ln.path.s0)) < 1e-4, '未翻版起点 = 区间起点（参照）');

  const p0 = atArc(0);
  assert.ok(d(pf[0].at, p0) > d(pf[pf.length - 1].at, p0), '翻转版字序沿路径倒走');
  console.log(`✓ 翻转语义：区间镜像、起点换到未翻版区间终点、${pn.length} 片反走`);
}


{
  const tp = { type: 2, sub: LOOP, range: [3.2, 1.1], flip: true };
  const g = txt2FrameGeomFlip(tp, T);
  const payload = buildTxt2ForText(['Loop\r'], [{ fontSize: 18 }], [0], [g]);
  const back = parseTxt2Frames(payload)[0];
  const L1 = layoutPathText(MODEL, api, tp);
  const L2 = layoutPathText(MODEL, api, { type: 2, sub: back.sub, range: back.range, flip: false });
  assert.equal(L1.overflow, L2.overflow);
  const p1 = L1.lines[0].pieces, p2 = L2.lines[0].pieces;
  assert.equal(p1.length, p2.length, '闭合绕圈：片数一致');
  for (let k = 0; k < p1.length; k++) {
    assert.equal(p2[k].text, p1[k].text, `闭合第 ${k} 片同一字形`);
    assert.ok(near(p1[k].at[0], p2[k].at[0], 1e-4) && near(p1[k].at[1], p2[k].at[1], 1e-4), `闭合第 ${k} 片锚点全等`);
    assert.ok(Math.abs(angNorm(p1[k].rot - p2[k].rot)) < 1e-6, `闭合第 ${k} 片角度全等`);
  }
  console.log(`✓ 闭合路径绕圈翻转：几何编码与标志编码 ${p1.length} 片逐片全等`);
}


{
  const tp = { type: 2, sub: WAVE, range: [0.4, 2.2], flip: true, orientation: 'horizontal' };
  const back = readTextOnPath({ textOnPath: buildTextOnPathDesc(tp) });
  assert.equal(back.flip, true);
  assert.deepEqual(back.range, [0.4, 2.2]);
  samePoints(segmentsToFrame(subSegments(back.sub)), segmentsToFrame(subSegments(WAVE)), '描述符几何往返');
  const file = new URL('../../corpus/real/text-path.psd', import.meta.url);
  if (fs.existsSync(file)) {
    const bytes = fs.readFileSync(file);
    const { flat } = parseLayerTree(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const L = flat.find(x => x.text && x.text.pathText);
    assert.equal(L.text.pathText.flip, false, '原生样本未翻转（回归）');
  }
  console.log('✓ 描述符翻转往返；原生样本 flip=false 不受影响');
}


{
  const tp = { type: 2, sub: WAVE, range: [0.4, 2.2], flip: false };
  const m0 = pathTextMarkers(tp), v0 = pathTextVisualMarkers(tp);
  assert.ok(near(v0.start.t, m0.start.t) && near(v0.end.t, m0.end.t), '未翻转标记一致');
  const tpF = { ...tp, flip: true };
  const vF = pathTextVisualMarkers(tpF), mF = pathTextMarkers(tpF);
  assert.ok(near(vF.start.t, mF.end.t) && near(vF.end.t, mF.start.t), '翻转：视觉头 = 存储参数的尾');
  assert.ok(Math.abs(angNorm(vF.start.ang - mF.end.ang) - Math.PI) < 1e-9, '视觉起点切线反向');
  console.log('✓ pathTextVisualMarkers：翻转换位 + 切线反向；pathTextMarkers 口径不变（web 拖拽依赖）');
}


{
  const dir = new URL('../ps-probe/rea/pathtext-flip-20261103/', import.meta.url);
  const want = ['pathtext-normal.psd', 'pathtext-flip-flag.psd', 'pathtext-flip-geom.psd'];
  if (want.every(f => fs.existsSync(new URL(f, dir)))) {
    const readDoc = f => {
      const bytes = fs.readFileSync(new URL(f, dir));
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
      const { flat } = parseLayerTree(ab);
      const L = flat.find(x => x.text && x.text.pathText);
      assert.ok(L, f + ' 有路径文字层');
      const blk = readGlobalBlock(ab, 'Txt2');
      const fr = (parseTxt2Frames(blk) || []).find(x => x && x.type === 2) || null;
      return { tp: L.text.pathText, fr };
    };
    const norm = readDoc('pathtext-normal.psd');
    assert.equal(norm.tp.flip, false, '正样本描述符未翻转');
    assert.equal(norm.fr.flip, false, '正样本 Txt2 框未翻转');
    const flag = readDoc('pathtext-flip-flag.psd');
    assert.equal(flag.tp.flip, true, '标志编码描述符 flip=true');
    assert.equal(flag.fr.flip, true, '标志编码 Txt2 框 /11/0=true');
    samePoints(segmentsToFrame(subSegments(flag.tp.sub)), segmentsToFrame(subSegments(norm.tp.sub)), '标志编码描述符几何与正样本一致');
    samePoints(segmentsToFrame(subSegments(flag.fr.sub)), segmentsToFrame(subSegments(norm.fr.sub)), '标志编码 Txt2 几何与正样本一致');
    const geom = readDoc('pathtext-flip-geom.psd');
    assert.equal(geom.tp.flip, true, '几何编码描述符保留编辑器模型 flip=true');
    samePoints(segmentsToFrame(subSegments(geom.tp.sub)), segmentsToFrame(subSegments(norm.tp.sub)), '几何编码描述符几何与正样本一致');
    assert.equal(geom.fr.flip, false, '几何编码 Txt2 框不写 /11');
    samePoints(segmentsToFrame(subSegments(geom.fr.sub)), segmentsToFrame(subSegments(reverseSub(norm.fr.sub))), '几何编码 Txt2 几何 = 反向路径');
    console.log('✓ 探针 PSD 三份读回：描述符（编辑器模型）与 Txt2 框（PS 载体）各就各位');
  } else {
    console.log('－ 探针 PSD 不在（tools/ps-probe/rea/pathtext-flip-20261103/），跳过自检');
  }
}

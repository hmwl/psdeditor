import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildTxt2ForText } from '../../core/txt2-patch.js';
import { parseEngineData } from '../../core/engine-data.js';
import { parseLayerTree } from '../../core/psd-parse.js';
import { parseTxt2Frames, readTextOnPath, txt2FrameFor, frameToSub, subSegments, segmentsToFrame } from '../../core/text-path.js';
import { buildTextOnPathDesc } from '../../core/text-path.js';

const near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps;
const samePoints = (a, b, label) => {
  assert.equal(a.length, b.length, label + ' 点数');
  for (let i = 0; i < a.length; i += 2) {
    assert.ok(near(a[i], b[i]) && near(a[i + 1], b[i + 1]), `${label} 第 ${i / 2} 点 (${a[i]},${a[i + 1]}) ≠ (${b[i]},${b[i + 1]})`);
  }
};
const frameOf = payload => {
  const ed = parseEngineData(payload);
  const obj = ed['1']['1']['0'];
  return { ed, obj, frame: ed['0']['8']['0'][obj['1']['0'][0]['0']] };
};



{
  const file = new URL('../../corpus/real/text-path.psd', import.meta.url);
  if (fs.existsSync(file)) {
    const bytes = fs.readFileSync(file);
    const { flat } = parseLayerTree(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const L = flat.find(x => x.text && x.text.pathText);
    assert.ok(L, 'PS 样本里有路径文字层');
    assert.equal(L.text.pathText.type, 2);
    assert.deepEqual(L.text.pathText.range, [1.48867, 3]);
    const anchors = L.text.pathText.sub.knots.map(k => k.anchor);
    assert.deepEqual(anchors[0].map(v => Math.round(v)), [0, 130]);
    assert.deepEqual(anchors[3].map(v => Math.round(v)), [480, 130]);
    const payload = buildTxt2ForText(['Path Text\r'], [{ font: 'MyriadPro-Regular', fontSize: 50 }], [0],
      [txt2FrameFor(L.text.pathText, L.text.transform)]);
    const { obj, frame } = frameOf(payload);
    assert.equal(obj['0']['10']['0'], 4, '路径文字对象类型 = 4');
    assert.equal(frame['0']['2']['0'], 2, '框类型 = 2（路径）');
    assert.deepEqual(frame['0']['2']['6'].map(v => +v), [1.48867, 3], '起终点参数');
    assert.deepEqual(frame['0']['2']['2'].map(v => Math.round(+v)), [1, 0, 0, 1, -60, -90], '框矩阵 = 层变换的逆');
    const cps = frame['0']['1']['0'].map(Number);
    samePoints(cps.slice(0, 8), [60, 220, 60, 220, 180, 90, 180, 90], '文档坐标 CP');
    const back = parseTxt2Frames(payload)[0];
    assert.equal(back.type, 2);
    assert.deepEqual(back.range, [1.48867, 3]);
    samePoints(segmentsToFrame(subSegments(back.sub)), segmentsToFrame(subSegments(L.text.pathText.sub)), '局部坐标往返');

    const desc = readTextOnPath({ textOnPath: buildTextOnPathDesc({ ...L.text.pathText, orientation: 'horizontal' }) });
    samePoints(segmentsToFrame(subSegments(desc.sub)), segmentsToFrame(subSegments(L.text.pathText.sub)), '描述符往返');
    console.log(`✓ 路径文字：PS 原生样本 ${L.name} 的框/矩阵/起终点读回一致，写回 Txt2 与描述符可往返`);
  }
}


{
  const docSub = { closed: false, knots: [
    { anchor: [10, 50], in: [10, 50], out: [30, 0] },
    { anchor: [90, 50], in: [70, 0], out: [90, 50] },
  ] };
  const tp = { type: 2, sub: docSub, range: [0, 1], flip: false };
  const f = txt2FrameFor(tp, [2, 0, 0, 2, 10, 20]);
  const payload = buildTxt2ForText(['Curve\r', 'Plain\r'], [{ fontSize: 24 }, { fontSize: 12 }], [3, 1], [f, null]);
  const ed = parseEngineData(payload);
  assert.deepEqual(Object.keys(ed['1']['1']).filter(k => /^\d+$/.test(k)).sort((a, b) => a - b), ['0', '1', '2', '3']);
  const pathObj = ed['1']['1']['3'], plainObj = ed['1']['1']['1'];
  assert.equal(pathObj['0']['10']['0'], 4);
  assert.equal(plainObj['0']['10']['0'], 1);
  const frames = ed['0']['8']['0'];
  assert.equal(frames.length, 4, '框与对象同数');
  const pathFrame = frames[pathObj['1']['0'][0]['0']];
  const plainFrame = frames[plainObj['1']['0'][0]['0']];
  assert.equal(pathFrame['0']['2']['0'], 2);
  assert.equal(plainFrame['0']['2']['0'], undefined, '普通文字沿用模板点框');

  const cps = pathFrame['0']['1']['0'].map(Number);
  assert.ok(near(cps[0], 30) && near(cps[1], 120), '文档坐标 = 变换(局部)');
  const m = pathFrame['0']['2']['2'].map(Number);
  const q = [m[0] * cps[0] + m[2] * cps[1] + m[4], m[1] * cps[0] + m[3] * cps[1] + m[5]];
  assert.ok(near(q[0], 10) && near(q[1], 50), '矩阵把文档点变回局部');
  const back = parseTxt2Frames(payload);
  assert.equal(back[3].type, 2);
  samePoints(segmentsToFrame(subSegments(back[3].sub)), segmentsToFrame(subSegments(docSub)), '缩放/平移路径往返');
  assert.equal(back[1], null, '普通文字的框没有路径几何');
  console.log('✓ 路径文字：多文字层按 TextIndex 分配框，点文字不受影响');
}


{
  const sub = { closed: true, knots: [
    { anchor: [0, 0], in: [0, 0], out: [0, 0] },
    { anchor: [100, 0], in: [100, 0], out: [100, 0] },
    { anchor: [100, 60], in: [100, 60], out: [100, 60] },
    { anchor: [0, 60], in: [0, 60], out: [0, 60] },
  ] };
  const f = txt2FrameFor({ type: 1, sub, range: null }, [1, 0, 0, 1, 5, 6]);
  assert.equal(f.type, 1);
  assert.equal(f.matrix, null);
  const payload = buildTxt2ForText(['Area\r'], [{}], [0], [f]);
  const { frame, obj } = frameOf(payload);
  assert.equal(frame['0']['2']['0'], 1);
  assert.deepEqual(frame['0']['2']['6'].map(Number), [-2, -2]);
  assert.deepEqual(frame['0']['1']['0'].slice(0, 4).map(Number), [0, 0, 0, 0]);
  assert.equal(obj['0']['10']['0'], 1);
  console.log('✓ 区域文字：type 1 框写入文字空间 controlPoints');
}

import { fileURLToPath } from 'node:url';






import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const { createPsd } = await import(ROOT + '/core/psd-new.js');
const { applyEdits } = await import(ROOT + '/core/psd-edit.js');
const { parsePsdFull, parseTyShData, buildTyShData, editLayerText, extractLayerFragment } = await import(ROOT + '/core/psd-parse.js');
const { serializeDescriptor } = await import(ROOT + '/core/psd-descriptor.js');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; console.log('✓', m); };


function tyshDataOf(buf, index) {
  const frag = extractLayerFragment(buf, { kind: 'layerBlock', layerIndex: index, key: 'TySh' });
  assert.ok(frag, `图层 ${index} 没有 TySh 块`);
  const u8 = frag.data;
  const sig = String.fromCharCode(...u8.slice(0, 4));
  const big = sig === '8B64';
  const hdr = big ? 16 : 12;
  assert.equal(String.fromCharCode(...u8.slice(4, 8)), 'TySh', '片段不是 TySh 块');
  return u8.slice(hdr);
}
const baseDoc = () => applyEdits(createPsd({ width: 400, height: 300, background: 'white', name: 't' }), [{ op: 'createLayer', at: 1, name: '底' }]).buffer;
const addText = (buf, op) => applyEdits(buf, [{ op: 'addTextLayer', text: 'Warp 我', x: 60, y: 120, ...op }]).buffer;


const PROBE = path.join(ROOT, 'corpus/real/probe-text.psd');
let nativeWarpBytes = null;
if (fs.existsSync(PROBE)) {
  const probe = fs.readFileSync(PROBE);
  const psd = parsePsdFull(probe);
  const li = psd.layers.findIndex(l => l.text);
  assert.ok(li >= 0, 'probe-text.psd 里没找到文字层');
  const raw = tyshDataOf(probe, li);
  const t = parseTyShData(raw);
  nativeWarpBytes = Buffer.from(serializeDescriptor(t.textWarp));

  ok(nativeWarpBytes.length === 186, `PS 2026 原生 warpNone warp 描述符 186 字节（实测 ${nativeWarpBytes.length}）`);
  ok(Buffer.compare(nativeWarpBytes, Buffer.from(tyshDataOf(probe, li).slice(-nativeWarpBytes.length - t.textTail.length, -t.textTail.length))) === 0,
    '原生 warp 字节从 TySh 尾部原样定位（parseTyShData 切分无误）');
} else {
  console.log('跳过原生字节对照（没有 corpus/real/probe-text.psd）');
}

const b0 = baseDoc();
const noneBuf = addText(b0, { warp: { style: 'warpNone' } });
{
  const li = parsePsdFull(noneBuf).layers.length - 1;
  const t = parseTyShData(tyshDataOf(noneBuf, li));
  const w = t.textWarp;
  ok(w.__classID === 'warp' && w.__explicit && w.__explicit.__classID, 'warpNone：类 ID warp（4 字符显式长度，与原生同）');
  ok(w.warpStyle.value === 'warpNone' && w.warpValue === 0 && w.warpPerspective === 0 && w.warpPerspectiveOther === 0 && w.warpRotate.value === 'Hrzn',
    'warpNone：5 键 = 样式/弯曲0/水平扭曲0/垂直扭曲0/方向Hrzn（PS 2026 warpNone 形态）');
  ok(w.__doub && w.__doub.warpValue && w.__doub.warpPerspective && w.__doub.warpPerspectiveOther, '三个百分比是 doub 类型（原生同）');
  if (nativeWarpBytes) ok(Buffer.compare(Buffer.from(serializeDescriptor(w)), nativeWarpBytes) === 0, '我们写出的 warpNone 与原生 186 字节逐字节相同');

  const rebuilt = buildTyShData({ ...parseTyShData(tyshDataOf(noneBuf, li)) }, t.text, t.textWarp);
  ok(Buffer.compare(Buffer.from(rebuilt), Buffer.from(tyshDataOf(noneBuf, li))) === 0, 'TySh 块 parse → build 字节级往返一致（warpNone）');
}


const cases = [
  ['arc25', { style: 'warpArc', bend: 25 }],
  ['archV', { style: 'warpArch', bend: 50, vertical: true }],
  ['bulgeHV', { style: 'warpBulge', bend: 75, h: -12, v: 18 }],
  ['arcNeg', { style: 'warpArc', bend: -37, h: -12, v: 18, vertical: true }],
  ['flagDefault', { style: 'warpFlag' }],
  ['shellUpper', { style: 'warpShellUpper', bend: 100 }],
  ['twist', { style: 'warpTwist', bend: -100 }],
];
const presetBufs = {};
for (const [tag, warp] of cases) {
  const buf = addText(b0, { warp });
  const li = parsePsdFull(buf).layers.length - 1;
  const back = parsePsdFull(buf).layers[li].textWarp;
  const wantBend = warp.bend === undefined ? (warp.style === 'warpNone' ? 0 : 50) : warp.bend;
  ok(back.warpStyle.value === warp.style
    && back.warpValue === wantBend
    && back.warpPerspective === (warp.h || 0)
    && back.warpPerspectiveOther === (warp.v || 0)
    && back.warpRotate.value === (warp.vertical ? 'Vrtc' : 'Hrzn'),
    `${tag}：写 → 解析回读字段一致（${warp.style} ${wantBend}% ${warp.vertical ? 'Vrtc' : 'Hrzn'}）`);
  const raw = tyshDataOf(buf, li);
  const t = parseTyShData(raw);
  const rebuilt = buildTyShData({ ...t }, t.text, t.textWarp);
  ok(Buffer.compare(Buffer.from(rebuilt), Buffer.from(raw)) === 0, `${tag}：TySh 块 parse → build 字节级往返一致`);
  const re2 = serializeDescriptor(parseTyShData(rebuilt).textWarp);
  ok(Buffer.compare(Buffer.from(re2), Buffer.from(serializeDescriptor(t.textWarp))) === 0, `${tag}：warp 子描述符再序列化字节一致`);
  presetBufs[tag] = buf;
}


{
  const li = parsePsdFull(presetBufs.arc25).layers.length - 1;
  const w = parseTyShData(tyshDataOf(presetBufs.arc25, li)).textWarp;
  const keys = Object.keys(w).filter(k => !k.startsWith('__'));
  ok(JSON.stringify(keys) === JSON.stringify(['warpStyle', 'warpValue', 'warpPerspective', 'warpPerspectiveOther', 'warpRotate']),
    '数据键顺序 = PS 原生顺序（warpStyle/warpValue/warpPerspective/warpPerspectiveOther/warpRotate）');
}


{
  const plain = addText(b0, {});
  const li = parsePsdFull(plain).layers.length - 1;
  const before = parsePsdFull(plain).layers[li].textWarp;
  ok(before.warpStyle.value === 'warpNone', '不带 warp 参数：沿用模板的 warpNone 描述符（行为不变）');
  const cur = String(parsePsdFull(plain).layers[li].text['Txt ']).replace(/\r$/, '');
  const warped = editLayerText(plain, li, cur, { warp: { __explicit: { __classID: true }, __name: '', __classID: 'warp',
    warpStyle: { __enumType: 'warpStyle', value: 'warpFish' }, warpValue: 33, warpPerspective: -8, warpPerspectiveOther: 5,
    __doub: { warpValue: true, warpPerspective: true, warpPerspectiveOther: true },
    warpRotate: { __enumType: 'Ornt', value: 'Hrzn' } } });
  const after = parsePsdFull(warped).layers[li].textWarp;
  ok(after.warpStyle.value === 'warpFish' && after.warpValue === 33 && after.warpPerspective === -8 && after.warpPerspectiveOther === 5,
    'editLayerText 整份替换 warp 描述符：字段读回一致');
  const t = parseTyShData(tyshDataOf(warped, li));
  const rebuilt = buildTyShData({ ...t }, t.text, t.textWarp);
  ok(Buffer.compare(Buffer.from(rebuilt), Buffer.from(tyshDataOf(warped, li))) === 0, 'warp 替换后的 TySh 块字节级往返一致');

  const cleared = editLayerText(warped, li, cur, { warp: { __explicit: { __classID: true }, __name: '', __classID: 'warp',
    warpStyle: { __enumType: 'warpStyle', value: 'warpNone' }, warpValue: 0, warpPerspective: 0, warpPerspectiveOther: 0,
    __doub: { warpValue: true, warpPerspective: true, warpPerspectiveOther: true },
    warpRotate: { __enumType: 'Ornt', value: 'Hrzn' } } });
  const cw = parsePsdFull(cleared).layers[li].textWarp;
  ok(cw.warpStyle.value === 'warpNone' && cw.warpValue === 0, 'warpFish → warpNone：值清零（对话框「无」口径）');
  if (nativeWarpBytes) ok(Buffer.compare(Buffer.from(serializeDescriptor(cw)), nativeWarpBytes) === 0, '清零后的 warpNone 与原生 186 字节逐字节相同');
}


for (const [tag, warp] of [
  ['warp 不是对象', 42],
  ['未知样式', { style: 'warpBanana' }],
  ['cylinder 不是文字样式', { style: 'warpCylinder', bend: 25 }],
  ['弯曲越界', { style: 'warpArc', bend: 120 }],
  ['扭曲越界', { style: 'warpArc', v: -101 }],
  ['非数字', { style: 'warpArc', h: 'x' }],
  ['vertical 不是布尔', { style: 'warpArc', vertical: 'yes' }],
]) {
  let threw = null;
  try { addText(b0, { warp }); } catch (e) { threw = e; }
  ok(threw && /warp/.test(String(threw.message)), `${tag} 被拒绝：${threw ? String(threw.message).slice(0, 60) : '没抛'}`);
}

console.log(`\n全部通过：${n} 条断言`);

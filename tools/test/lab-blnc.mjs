









import assert from 'node:assert/strict';
const { compositeLab } = await import(new URL('../../core/lab-compose.js', import.meta.url));


const blncOut = (L, a, b, params, depth = 8) => {
  const px = depth === 8 ? 1 : 257;
  const base = { bounds: { left: 0, top: 0, right: 1, bottom: 1 }, width: 1, height: 1, opacity: 255, blendMode: 'norm',
    nativePlanes: { 0: depth === 8 ? Uint8Array.from([L]) : Uint16Array.from([L * px]),
      1: depth === 8 ? Uint8Array.from([a]) : Uint16Array.from([a * px]),
      2: depth === 8 ? Uint8Array.from([b]) : Uint16Array.from([b * px]), [-1]: Uint8Array.from([255]) } };
  const adj = { width: 0, height: 0, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, opacity: 255, blendMode: 'norm',
    adjustment: { key: 'blnc', params } };
  const out = compositeLab({ width: 1, height: 1, depth, mode: 9, layers: [base, adj] });
  return out;
};
const bytes = out =>
  [Math.round(out.planes[0][0] * 255), Math.round(out.planes[1][0] * 127) + 128, Math.round(out.planes[2][0] * 127) + 128];
const sh100 = { shadows: [0, 0, 100], midtones: [0, 0, 0], highlights: [0, 0, 0], preserveLuminosity: false };



assert.deepEqual(bytes(blncOut(32, 128, 128, sh100)), [32, 128, 181], 'L32 (0,0)→b181');
assert.deepEqual(bytes(blncOut(32, 128, 68, sh100)), [32, 128, 132], 'L32 (0,−60)→b132');
assert.deepEqual(bytes(blncOut(32, 128, 8, sh100)), [32, 128, 30], 'L32 (0,−120)→b30');
assert.deepEqual(bytes(blncOut(32, 128, 248, sh100)), [32, 128, 251], 'L32 (0,+120)→b251');
assert.deepEqual(bytes(blncOut(32, 196, 38, sh100)), [32, 196, 98], 'L32 (+68,−90)→b98');
assert.deepEqual(bytes(blncOut(32, 30, 158, sh100)), [32, 30, 201], 'L32 (−98,+30)→b201');
assert.deepEqual(bytes(blncOut(32, 218, 218, sh100)), [32, 218, 236], 'L32 (+90,+90)→b236');

assert.deepEqual(bytes(blncOut(64, 128, 128, sh100)), [64, 128, 181], 'L64 (0,0)→b181');
assert.deepEqual(bytes(blncOut(64, 128, 68, sh100)), [64, 128, 132], 'L64 (0,−60)→b132');

assert.deepEqual(bytes(blncOut(0, 128, 128, sh100)), [0, 128, 181], 'L0 (0,0)→b181');

assert.deepEqual(bytes(blncOut(75, 196, 16, sh100)), [75, 196, 46], 'L75 (68,−112)→b46');

assert.deepEqual(bytes(blncOut(96, 128, 68, sh100)), [96, 128, 69], 'L96 (0,−60)→b69 (db1)');
assert.deepEqual(bytes(blncOut(96, 128, 38, sh100)), [96, 128, 39], 'L96 (0,−90)→b39 (db1)');
assert.deepEqual(bytes(blncOut(96, 128, 98, sh100)), [96, 128, 99], 'L96 (0,−30)→b99 (db1)');
assert.deepEqual(bytes(blncOut(96, 128, 128, sh100)), [96, 128, 128], 'L96 (0,0) 不动');
assert.deepEqual(bytes(blncOut(96, 128, 188, sh100)), [96, 128, 188], 'L96 (0,+60) 不动');
assert.deepEqual(bytes(blncOut(96, 128, 158, sh100)), [96, 128, 158], 'L96 (0,+30) 不动');

assert.deepEqual(bytes(blncOut(128, 128, 128, sh100)), [128, 128, 128], 'L128 灰不动');
assert.deepEqual(bytes(blncOut(128, 128, 68, sh100)), [128, 128, 68], 'L128 (0,−60) 不动');
assert.deepEqual(bytes(blncOut(224, 128, 128, sh100)), [224, 128, 128], 'L224 不动');
assert.deepEqual(bytes(blncOut(252, 153, 115, sh100)), [252, 153, 115], 'L252 不动');


const mtCR = { shadows: [0, 0, 0], midtones: [100, 0, 0], highlights: [0, 0, 0], preserveLuminosity: false };
assert.deepEqual(bytes(blncOut(32, 153, 115, mtCR)), [32, 153, 115], 'C-R+100 恒等');
assert.deepEqual(bytes(blncOut(128, 196, 16, mtCR)), [128, 196, 16], 'C-R+100 恒等 (L128)');
const mtCRpl = { ...mtCR, preserveLuminosity: true };
assert.deepEqual(bytes(blncOut(75, 196, 16, mtCRpl)), [75, 196, 16], 'C-R+100+PL 恒等');
const allZero = { shadows: [0, 0, 0], midtones: [0, 0, 0], highlights: [0, 0, 0], preserveLuminosity: true };
assert.deepEqual(bytes(blncOut(64, 128, 128, allZero)), [64, 128, 128], '全零恒等');


const refused = (L, a, b, params, depth = 8) => {
  const out = blncOut(L, a, b, params, depth);
  assert.equal(out.supported, false, '应拒绝: ' + JSON.stringify(params) + ' depth=' + depth);
};
refused(32, 128, 128, { ...sh100, preserveLuminosity: true }, 8);
refused(32, 128, 128, { shadows: [50, 0, 0], midtones: [0, 0, 0], highlights: [0, 0, 0], preserveLuminosity: false });
refused(32, 128, 128, { shadows: [0, 40, 0], midtones: [0, 0, 0], highlights: [0, 0, 0], preserveLuminosity: false });
refused(32, 128, 128, { shadows: [0, 0, 50], midtones: [0, 30, 0], highlights: [0, 0, 0], preserveLuminosity: false });
refused(32, 128, 128, { shadows: [0, 0, 0], midtones: [0, 0, 0], highlights: [0, 0, 30], preserveLuminosity: false });
refused(32, 128, 128, { shadows: [0, 0, -50], midtones: [0, 0, 0], highlights: [0, 0, 0], preserveLuminosity: false });
refused(32, 128, 128, { shadows: [0, 0, 60], midtones: [30, 0, 0], highlights: [0, 0, 0], preserveLuminosity: false });
refused(32, 128, 128, { shadows: [0, 0, 100], midtones: [0, 0, 0], highlights: [0, 0, 0], preserveLuminosity: false }, 16);


{
  const out100 = bytes(blncOut(32, 128, 128, sh100))[2];
  const out50 = bytes(blncOut(32, 128, 128, { ...sh100, shadows: [0, 0, 50] }))[2];
  assert.ok(out50 > 128 && out50 < out100, `v=50 应正向且弱于 v=100：${out50} vs ${out100}`);
}

console.log('lab-blnc: 全部断言通过');

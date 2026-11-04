

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
import { inflate, inflateRaw, inflateZlib, setInflateBackend, deflateStore } from '../../core/inflate.js';
import { inflateWasmStats, setInflateWasmBytes } from '../../core/inflate-wasm.js';

const wasmBytes = readFileSync(new URL('../../core/native/inflate_wasm.wasm', import.meta.url));
assert.ok(setInflateWasmBytes(wasmBytes), 'wasm 实例化失败');


function corpus(kind, n) {
  const out = new Uint8Array(n);
  let s = 0x9e3779b9;
  const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  if (kind === 'random') for (let i = 0; i < n; i++) out[i] = (rnd() * 256) | 0;
  else if (kind === 'runs') for (let i = 0; i < n; i++) out[i] = i % 4096 < 2048 ? (i / 4096 | 0) & 255 : 0;
  else if (kind === 'ramp') for (let i = 0; i < n; i++) out[i] = i & 255;
  else if (kind === 'text') { const words = ['photoshop', 'psd', '图层', '压缩', 'deflate']; let p = 0; const enc = new TextEncoder(); while (p < n) { const w = enc.encode(words[(rnd() * words.length) | 0] + ' '); out.set(w.subarray(0, Math.min(w.length, n - p)), p); p += w.length; } }
  return out;
}

const dataSets = [
  ['random', 1 << 16], ['random', 1 << 20], ['runs', 1 << 18], ['ramp', 1 << 17], ['text', 1 << 19], ['text', 37],
];
const variants = [];
for (const [kind, n] of dataSets) {
  const data = corpus(kind, n);
  for (const level of [0, 1, 6, 9]) {
    variants.push({ name: `zlib ${kind}/${n} L${level}`, src: zlib.deflateSync(data, { level }), raw: false, expected: n });
    variants.push({ name: `raw ${kind}/${n} L${level}`, src: zlib.deflateRawSync(data, { level }), raw: true, expected: n });
  }
  variants.push({ name: `rle ${kind}/${n}`, src: zlib.deflateRawSync(data, { level: 6, strategy: zlib.constants.Z_RLE }), raw: true, expected: n });
  variants.push({ name: `fixed ${kind}/${n}`, src: zlib.deflateRawSync(data, { level: 1, strategy: zlib.constants.Z_FIXED }), raw: true, expected: n });
  variants.push({ name: `store ${kind}/${n}`, src: new Uint8Array(deflateStore(data)), raw: false, expected: n });
}

const hash = b => createHash('sha256').update(b).digest('hex');


setInflateBackend(null);
const jsOut = variants.map(v => {
  if (v.raw) return inflateRaw(v.src, { expectedSize: v.expected, pure: true });
  return inflate(v.src, { expectedSize: v.expected, pure: true });
});
const jsHash = jsOut.map(hash);


assert.ok(setInflateWasmBytes(wasmBytes), 'wasm 注入失败');
const stats0 = inflateWasmStats();
for (let i = 0; i < variants.length; i++) {
  const v = variants[i];
  const out = v.raw ? inflateRaw(v.src, { expectedSize: v.expected }) : inflate(v.src, { expectedSize: v.expected });
  assert.equal(out.length, v.expected, `${v.name} 输出长度`);
  assert.equal(hash(out), jsHash[i], `${v.name} 必须与纯 JS 逐字节一致`);
}
const stats1 = inflateWasmStats();

assert.equal(stats1.runs - stats0.runs, variants.length, `所有合法流都应命中 wasm（实际 ${stats1.runs - stats0.runs}/${variants.length}）`);
assert.equal(stats1.fallbacks - stats0.fallbacks, 0, '合法流不应回退 JS');
console.log(`✓ 逐字节一致：${variants.length} 组（zlib/raw × 压缩级 × stored/fixed/dynamic/RLE × 4 类语料，全部命中 wasm）`);


{


  const full = zlib.deflateSync(corpus('text', 1 << 14));
  const cut = full.subarray(0, 20);
  setInflateBackend(null);
  let jsThrew = '';
  try { inflateRaw(cut.subarray(2), { expectedSize: 1 << 14, pure: true }); } catch (e) { jsThrew = String(e.message || e); }
  assert.ok(jsThrew, '纯 JS 对截断流应抛错');
  assert.ok(setInflateWasmBytes(wasmBytes), 'wasm 注入失败');
  const before = inflateWasmStats();
  let beThrew = '';
  try { inflateRaw(cut.subarray(2), { expectedSize: 1 << 14 }); } catch (e) { beThrew = String(e.message || e); }
  const after = inflateWasmStats();
  assert.equal(beThrew, jsThrew, 'wasm 后端下截断流应同样抛 JS 的人话错误');
  assert.ok(after.fallbacks > before.fallbacks, '截断流应触发 wasm 让位（fallback 计数增加）');
  console.log(`✓ 损坏流：内核让位 → JS 抛准确错误（${jsThrew.slice(0, 40)}）`);
}


{
  const N = 64 << 20;
  const data = corpus('text', N);
  const src = zlib.deflateSync(data, { level: 6 });
  const t0 = performance.now();
  const a = inflate(src, { expectedSize: N, pure: true });
  const jsMs = performance.now() - t0;
  const t1 = performance.now();
  const before = inflateWasmStats();
  const b = inflate(src, { expectedSize: N });
  const waMs = performance.now() - t1;
  const after = inflateWasmStats();
  assert.equal(hash(b), hash(a), '基准输出一致');
  assert.ok(after.runs > before.runs && after.fallbacks === before.fallbacks, '基准必须命中 wasm 且不回退');
  console.log(`64MB 文本 L6：JS ${jsMs.toFixed(0)}ms → wasm ${waMs.toFixed(0)}ms（${(jsMs / waMs).toFixed(1)}×），输出 ${(N / 1048576).toFixed(0)}MB 一致`);

}
console.log('✓ inflate wasm 内核对拍与基准通过');

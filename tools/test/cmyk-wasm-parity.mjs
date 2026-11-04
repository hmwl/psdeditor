

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { rgbaBandToCmykWasm, setCmykWasmBytes } from '../../core/cmyk-wasm.js';
import { rgbaBandToCmykJs } from '../../core/cmyk-convert.js';

const wasmBytes = readFileSync(new URL('../../core/native/cmyk_wasm.wasm', import.meta.url));
assert.ok(setCmykWasmBytes(wasmBytes), 'wasm 实例化失败');

function corpus(kind, n) {
  const out = new Uint8Array(n * 4);
  let s = 0x2f6e2b1;
  const rnd = () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  if (kind === 'random') for (let i = 0; i < n * 4; i++) out[i] = (rnd() * 256) | 0;
  else if (kind === 'photo') { let v = 0; for (let i = 0; i < n; i++) { v = Math.max(0, Math.min(255, v + rnd() * 60 - 30)); out[i * 4] = v; out[i * 4 + 1] = Math.max(0, v - 10 + rnd() * 20) | 0; out[i * 4 + 2] = Math.max(0, 255 - v - rnd() * 30) | 0; out[i * 4 + 3] = 255; } }
  else if (kind === 'trans') for (let i = 0; i < n; i++) { out[i * 4] = (rnd() * 256) | 0; out[i * 4 + 1] = (rnd() * 256) | 0; out[i * 4 + 2] = (rnd() * 256) | 0; out[i * 4 + 3] = (rnd() * 256) | 0; }
  else if (kind === 'gray') for (let i = 0; i < n; i++) { const v = [0, 255, 128, 254, 1, 127][(i * 7) % 6]; out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v; out[i * 4 + 3] = 255; }
  return out;
}

const hash = b => createHash('sha256').update(b).digest('hex');
const sizes = [1, 255, 4096, 65536, 1 << 20];
let compared = 0;
for (const kind of ['random', 'photo', 'trans', 'gray']) {
  for (const n of sizes) {
    const data = corpus(kind, n);
    const a = rgbaBandToCmykJs(data, n);
    const b = rgbaBandToCmykWasm(data, n);
    assert.ok(b, `${kind}/${n} wasm 应产出`);
    assert.equal(b.length, n * 4);
    let diff = -1;
    for (let i = 0; i < b.length; i++) if (a[i] !== b[i]) { diff = i; break; }
    assert.ok(diff < 0, `${kind}/${n} 必须逐字节一致（首个差异 @${diff}: js=${a[diff]} wasm=${b[diff]}）`);
    compared++;
  }
}
console.log(`✓ 逐字节一致：${compared} 组（random/photo/trans/gray × ${sizes.length} 档尺寸）`);


{
  const N = 16 << 20;
  const data = corpus('photo', N);
  rgbaBandToCmykJs(data, N); rgbaBandToCmykWasm(data, N);
  let t0 = performance.now();
  const a = rgbaBandToCmykJs(data, N);
  const jsMs = performance.now() - t0;
  t0 = performance.now();
  const b = rgbaBandToCmykWasm(data, N);
  const waMs = performance.now() - t0;
  assert.equal(hash(b), hash(a), '基准输出一致');
  console.log(`16M 像素照片型：JS ${jsMs.toFixed(0)}ms → wasm ${waMs.toFixed(0)}ms（${(jsMs / waMs).toFixed(2)}×）`);
}
console.log('✓ CMYK 分色 wasm 内核对拍通过');

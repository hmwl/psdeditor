


import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createJpegEncoder, createJpegEncoderJs, setJpegWasmBytes } from '../../core/jpeg-encode.js';
import { rgbaBandToCmykJs } from '../../core/cmyk-convert.js';
import { rgbaBandToCmykWasm, setCmykWasmBytes } from '../../core/cmyk-wasm.js';

const wasmBytes = readFileSync(new URL('../../core/native/jpeg_wasm.wasm', import.meta.url));
assert.ok(setJpegWasmBytes(wasmBytes), 'JPEG wasm 实例化失败');
const cmykBytes = readFileSync(new URL('../../core/native/cmyk_wasm.wasm', import.meta.url));
assert.ok(setCmykWasmBytes(cmykBytes), 'CMYK wasm 实例化失败');


function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function fillRGBA(buf, r, alphaChance = 0.2) {
  for (let i = 0; i < buf.length; i += 4) {
    buf[i] = (r() * 256) | 0; buf[i + 1] = (r() * 256) | 0; buf[i + 2] = (r() * 256) | 0;
    buf[i + 3] = r() < alphaChance ? ((r() * 256) | 0) : 255;
  }
}

async function encodeWith(make, { w, h, quality, cmyk, seed }) {
  const enc = make({ width: w, height: h, quality, cmyk });
  const r = rng(seed);
  const rows = new Uint8Array(w * 8 * 4);
  for (let y = 0; y < h; y += 8) {
    const n = Math.min(8, h - y);
    fillRGBA(rows.subarray(0, n * w * 4), r);
    enc.writeRows(rows, n);
  }
  return new Uint8Array(await enc.finish().arrayBuffer());
}

const cases = [];
for (const [w, h] of [[8, 8], [1, 1], [61, 47], [256, 256], [1000, 333], [129, 8]]) {
  for (const quality of [1, 30, 75, 90, 95, 100]) {
    cases.push({ w, h, quality, cmyk: false, seed: w * 1000 + h + quality });
    if (w >= 61) cases.push({ w, h, quality, cmyk: true, seed: w * 7 + h * 13 + quality });
  }
}

const hash = b => createHash('sha256').update(b).digest('hex');


const jsResults = [];
for (const c of cases) jsResults.push(await encodeWith(createJpegEncoderJs, c));
const wasmResults = [];
for (const c of cases) wasmResults.push(await encodeWith(createJpegEncoder, c));

let firstDiff = null;
for (let i = 0; i < cases.length; i++) {
  const a = jsResults[i], b = wasmResults[i];
  if (a.length !== b.length || !a.every((v, k) => v === b[k])) {
    if (!firstDiff) firstDiff = { c: cases[i], jsLen: a.length, wasmLen: b.length, jsHead: Buffer.from(a.subarray(0, 32)).toString('hex'), wasmHead: Buffer.from(b.subarray(0, 32)).toString('hex') };
  }
}
assert.ok(!firstDiff, 'JS 与 wasm 输出必须逐字节一致：' + JSON.stringify(firstDiff));
console.log(`✓ 字节级一致：${cases.length} 组（尺寸×质量×RGB/CMYK×半透明）sha256 全等`);


async function encodeFused(make, { w, h, quality, seed }, twoStage) {
  const r = rng(seed);
  const img = new Uint8Array(w * h * 4);
  fillRGBA(img, r);
  const enc = twoStage
    ? createJpegEncoderJs({ width: w, height: h, quality, cmyk: true })
    : make({ width: w, height: h, quality, cmyk: true, cmykFromRgba: true });
  for (let y = 0; y < h; y += 8) {
    const n = Math.min(8, h - y);
    const band = img.subarray(y * w * 4, (y + n) * w * 4);
    if (twoStage) enc.writeRows(rgbaBandToCmykJs(band, n * w), n);
    else enc.writeRows(band, n);
  }
  return new Uint8Array(await enc.finish().arrayBuffer());
}

const fusedCases = [];
for (const [w, h] of [[61, 47], [256, 129], [1000, 333]]) {
  for (const quality of [30, 75, 90, 100]) fusedCases.push({ w, h, quality, seed: w * 31 + h * 17 + quality });
}
const fusedRef = [], fusedJs = [], fusedWasm = [];
for (const c of fusedCases) {
  fusedRef.push(await encodeFused(createJpegEncoderJs, c, true));
  fusedJs.push(await encodeFused(createJpegEncoderJs, c, false));
  fusedWasm.push(await encodeFused(createJpegEncoder, c, false));
}
for (let i = 0; i < fusedCases.length; i++) {
  assert.equal(hash(fusedJs[i]), hash(fusedRef[i]), `cmykFromRgba JS 路径应与两阶段一致（case ${i}）`);
  assert.equal(hash(fusedWasm[i]), hash(fusedRef[i]), `cmykFromRgba wasm 路径应与两阶段一致（case ${i}）`);
}
console.log(`✓ cmykFromRgba：${fusedCases.length} 组与两阶段参考字节级一致（JS + wasm 双路径）`);


{
  const W = 5000, H = 8000, QUALITY = 90;
  const band = new Uint8Array(W * 8 * 4);
  fillRGBA(band, rng(42), 0);
  const run = async make => {
    const enc = make({ width: W, height: H, quality: QUALITY });
    const t0 = performance.now();
    for (let y = 0; y < H; y += 8) enc.writeRows(band, 8);
    const blob = enc.finish();
    return { ms: performance.now() - t0, bytes: blob.size };
  };
  const js = await run(createJpegEncoderJs);
  const wa = await run(createJpegEncoder);
  assert.equal(js.bytes, wa.bytes, '基准图字节一致');
  assert.ok(wa.ms < js.ms, `wasm 应更快（js ${js.ms}ms wasm ${wa.ms}ms）`);
  console.log(`40MP 彩噪 q90：JS ${js.ms.toFixed(0)}ms → wasm ${wa.ms.toFixed(0)}ms（${(js.ms / wa.ms).toFixed(1)}×），字节 ${wa.bytes} 一致`);
}


{
  const W = 4000, H = 4000, QUALITY = 90, BAND_ROWS = 256;
  const band = new Uint8Array(W * BAND_ROWS * 4);
  fillRGBA(band, rng(7), 0.15);
  const oldRun = () => {
    const enc = createJpegEncoder({ width: W, height: H, quality: QUALITY, cmyk: true });
    const t0 = performance.now();
    for (let y = 0; y < H; y += BAND_ROWS) {
      const n = Math.min(BAND_ROWS, H - y), b = n === BAND_ROWS ? band : band.subarray(0, n * W * 4);
      enc.writeRows(rgbaBandToCmykWasm(b, n * W), n);
    }
    const blob = enc.finish();
    return { ms: performance.now() - t0, bytes: blob.size };
  };
  const newRun = () => {
    const enc = createJpegEncoder({ width: W, height: H, quality: QUALITY, cmyk: true, cmykFromRgba: true });
    const t0 = performance.now();
    for (let y = 0; y < H; y += BAND_ROWS) {
      const n = Math.min(BAND_ROWS, H - y), b = n === BAND_ROWS ? band : band.subarray(0, n * W * 4);
      enc.writeRows(b, n);
    }
    const blob = enc.finish();
    return { ms: performance.now() - t0, bytes: blob.size };
  };
  const oldR = oldRun(), newR = newRun();
  assert.equal(oldR.bytes, newR.bytes, 'CMYK 融合前后字节应一致');
  console.log(`16MP CMYK q90：旧两阶段 ${oldR.ms.toFixed(0)}ms → 融合 ${newR.ms.toFixed(0)}ms（${(oldR.ms / newR.ms).toFixed(2)}×），字节 ${newR.bytes} 一致`);
}
console.log('✓ JPEG wasm 内核对拍与基准通过');

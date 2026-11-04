












import fs from 'node:fs';
import zlib from 'node:zlib';
import assert from 'node:assert/strict';
import { applyEdits } from '../../core/psd-edit.js';
import { parsePsdRaster } from '../../core/psd-raster.js';
import { compositeCMYK, cmykCompositeRGBA } from '../../core/cmyk-compose.js';
import { readEmbeddedProfile } from '../../core/doc-mode.js';
import { parseIcc } from '../../core/icc.js';
import { makeCodec } from '../../core/color-convert.js';
import { decodePNG, encodePNG as encodePNG2 } from '../../core/formats/png.js';

const SRC = new URL('../../corpus/real/probe-cmyk-ramps.psd', import.meta.url);
if (!fs.existsSync(SRC)) { console.log('⊘ 跳过：缺 corpus/real/probe-cmyk-ramps.psd'); process.exit(0); }
const base = fs.readFileSync(SRC);
const profile = parseIcc(readEmbeddedProfile(base));
assert.equal(profile.colorSpace, 'CMYK', '语料必须是 CMYK 文档');
const codec = makeCodec(profile);

const W = 260, H = 160, CYAN = [100, 0, 0, 0], MAGENTA = [0, 100, 0, 0], K100 = [0, 0, 0, 100], W0 = [0, 0, 0, 0];
const PS_MID = { perceptual: [131, 114, 171], smooth: [131, 114, 171], linear: [138, 110, 175] };

function render(method, stops) {
  const { buffer } = applyEdits(base, [{
    op: 'addFillLayer', kind: 'gradient',
    gradient: { type: 'linear', angle: 0, scale: 100, method, stops },
  }]);
  return buffer;
}
async function composite(bytes) {
  const doc = await parsePsdRaster(bytes, { keepNativePlanes: true, strictChannels: true });
  const nat = compositeCMYK(doc, W, H, { codec });
  assert.equal(nat.supported, true, JSON.stringify(nat.reasons));
  return cmykCompositeRGBA(nat, codec);
}
const at = (img, x, y) => [img.data[(y * W + x) * 4], img.data[(y * W + x) * 4 + 1], img.data[(y * W + x) * 4 + 2]];
const stops2 = [{ cmyk: CYAN, location: 0 }, { cmyk: MAGENTA, location: 1 }];

for (const method of ['perceptual', 'linear', 'smooth']) {
  const img = await composite(render(method, stops2));
  const mid = at(img, W >> 1, H >> 1);
  const ps = PS_MID[method];
  const bad = Math.max(...mid.map((v, c) => Math.abs(v - ps[c])));
  assert.ok(bad <= 2, `${method} 中点 ${mid} 与 PS ${ps} 差 ${bad} 级`);
  console.log(`✓ ${method} 青→洋红中点 ${mid} ≈ PS ${ps}`);


  const solid = cmyk => {
    const planes = cmyk.map(pct => new Uint8Array(1).fill(Math.round((1 - pct / 100) * 255)));
    const out = [0, 0, 0]; codec.toRgb8(planes, 0, out, 255); return out;
  };
  const l = at(img, 2, H >> 1), r = at(img, W - 3, H >> 1);
  const eC = solid(CYAN), eM = solid(MAGENTA);



  const dL = Math.max(...l.map((v, c) => Math.abs(v - eC[c]))), dR = Math.max(...r.map((v, c) => Math.abs(v - eM[c])));
  assert.ok(Math.max(dL, dR) <= 30, `端点应接近纯色标的剖面显示色：左 ${l} vs ${eC}，右 ${r} vs ${eM}`);
}


{
  const stops3 = [{ cmyk: CYAN, location: 0 }, { cmyk: K100, location: 0.5 }, { cmyk: MAGENTA, location: 1 }];
  for (const method of ['perceptual', 'linear', 'smooth']) {
    const img = await composite(render(method, stops3));
    const mid = at(img, W >> 1, H >> 1);
    assert.ok(mid.every(Number.isFinite), `${method} 三停点中点可渲染`);
  }
  console.log('✓ 三停点（青/黑/洋红）三种方法均可渲染');
}


{
  const bytes = render('perceptual', stops2);
  const doc = await parsePsdRaster(bytes, { keepNativePlanes: true, strictChannels: true });
  const out = compositeCMYK(doc, W, H, { codec: null });
  assert.equal(out.supported, false, '无剖面时非经典渐变必须拒绝');
  assert.match(out.reasons.join(), /渐变填充/, '拒绝原因应指向渐变填充');
  console.log('✓ 无文档剖面时非经典渐变如实拒绝');
}


{
  const bytes = render('classic', [{ cmyk: [0, 0, 0, 100], location: 0 }, { cmyk: [0, 0, 0, 0], location: 1 }]);
  const doc = await parsePsdRaster(bytes, { keepNativePlanes: true, strictChannels: true });
  const nat = compositeCMYK(doc, W, H, { codec });
  assert.equal(nat.supported, true, JSON.stringify(nat.reasons));
  const i = (H >> 1) * W + (W >> 1);

  const kMid = nat.planes[3][i];
  assert.ok(Math.abs(kMid - 128) <= 2, `经典 K 渐变中点存储应 ≈128，实际 ${kMid}`);
  assert.ok(Math.abs(nat.planes[0][i] - 255) === 0 && Math.abs(nat.planes[1][i] - 255) === 0, '经典 K 渐变不应引入彩色墨');
  console.log(`✓ 经典方法不回归（K 中点存储 ${kMid}，C/M 保持无墨）`);
}

console.log('✓ cmyk-gradient-nonclassic 全部通过');




{
  const PSDIR = new URL('../ps-probe/rea/cmykgrad-ps-out/', import.meta.url);
  const ENGINE = new URL('../ps-probe/rea/cmykgrad-probe-out/', import.meta.url);
  let done = 0;
  for (const [name, method, stops] of [
    ['cmyk-grad-perc-cm', 'perceptual', [{ cmyk: CYAN, location: 0 }, { cmyk: MAGENTA, location: 1 }]],
    ['cmyk-grad-smoo-cm', 'smooth', [{ cmyk: CYAN, location: 0 }, { cmyk: MAGENTA, location: 1 }]],
    ['cmyk-grad-lnr-cm', 'linear', [{ cmyk: CYAN, location: 0 }, { cmyk: MAGENTA, location: 1 }]],
    ['cmyk-grad-perc-mid30', 'perceptual', [{ cmyk: CYAN, location: 0, midpoint: 30 }, { cmyk: MAGENTA, location: 1 }]],
    ['cmyk-grad-perc-k', 'perceptual', [{ cmyk: K100, location: 0 }, { cmyk: W0, location: 1 }]],
    ['cmyk-grad-lnr-k', 'linear', [{ cmyk: K100, location: 0 }, { cmyk: W0, location: 1 }]],
    ['cmyk-grad-perc-3stop', 'perceptual', [{ cmyk: CYAN, location: 0 }, { cmyk: K100, location: 0.5 }, { cmyk: MAGENTA, location: 1 }]],
    ['cmyk-grad-smoo-3stop', 'smooth', [{ cmyk: CYAN, location: 0 }, { cmyk: K100, location: 0.5 }, { cmyk: MAGENTA, location: 1 }]],
  ]) {
    const psPath = new URL(name + '.ps.png', PSDIR);
    if (!fs.existsSync(psPath)) continue;
    const { buffer } = applyEdits(base, [{ op: 'addFillLayer', kind: 'gradient', gradient: { type: 'linear', angle: 0, scale: 100, method, stops } }]);
    const doc = await parsePsdRaster(buffer, { keepNativePlanes: true, strictChannels: true });
    const nat = compositeCMYK(doc, W, H, { codec });
    assert.equal(nat.supported, true, JSON.stringify(nat.reasons));
    const img = cmykCompositeRGBA(nat, codec);
    const ps = decodePNG(fs.readFileSync(psPath), { inflate: zlib.inflateSync });
    let over = 0, max = 0;
    for (let i = 0; i < W * H; i++) { let bad = false; for (let c = 0; c < 3; c++) { const d = Math.abs(img.data[i * 4 + c] - ps.rgba[i * 4 + c]); if (d > 8) bad = true; if (d > max) max = d; } if (bad) over++; }
    const pct = 100 * over / (W * H);
    assert.ok(pct <= 0.5, `${name}: ${pct.toFixed(3)}% 像素 >8（max ${max}）超出套件线`);

    try { fs.writeFileSync(new URL(name + '.engine.png', ENGINE), encodePNG2(new Uint8ClampedArray(img.data), W, H, { deflate: zlib.deflateSync })); } catch {}
    done++;
  }
  if (done) console.log(`✓ ${done} 张 PS 真值整图回归通过（≤0.5% 像素 >8）`);
}

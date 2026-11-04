




























import { blendSeparableChannel, adjustmentRenderParams } from './compose.js';
import { applyAdjustment, buildAdjustmentLut } from './adjust.js';
import { colorBalanceCurve } from './color-balance-curves.js';
import { floatToDisplayByte, displayByteToFloat } from './color-convert.js';

const MODES = new Set(['norm', 'mul ', 'scrn', 'dark', 'lite', 'diff', 'smud', 'over', 'hLit', 'sLit']);


const FLOAT32_LUT_TYPES = new Set(['curves', 'brightnessContrast']);

const FLOAT32_QUANT_TYPES = new Set(['blackWhite', 'hueSaturation']);



const PS32_IGNORED_ADJ = new Set(['nvrt', 'post', 'thrs', 'grdm', 'vibA']);

const quant255 = v => v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);


function interpLut(table, t) {
  if (t <= 0) return table[0];
  if (t >= 255) return table[255];
  const i = t | 0, f = t - i;
  return table[i] + (table[i + 1] - table[i]) * f;
}


function lutInterpToPlanes(lut, planes, n) {
  const t = [lut.r, lut.g, lut.b];
  for (let c = 0; c < 3; c++) {
    const table = t[c], p = planes[c];
    for (let i = 0; i < n; i++) p[i] = interpLut(table, p[i] * 255) / 255;
  }
  return planes;
}


function legacyBcToPlanes(ap, planes, n) {
  const mean = 127, b = ap.brightness, ct = ap.contrast;
  const k = ct >= 0 ? 100 / (100 - ct) : (100 + ct) / 100;
  for (let c = 0; c < 3; c++) {
    const p = planes[c];
    if (ct >= 100) { for (let i = 0; i < n; i++) p[i] = (quant255(p[i]) + b >= 127 ? 255 : 0) / 255; continue; }
    for (let i = 0; i < n; i++) p[i] = ((quant255(p[i]) + b - mean) * k + mean) / 255;
  }
  return planes;
}


function exposureToPlanes(ap, planes, n) {
  const lut = buildAdjustmentLut(ap);
  const t = [lut.r, lut.g, lut.b];
  for (let c = 0; c < 3; c++) {
    const table = t[c], p = planes[c];
    for (let i = 0; i < n; i++) p[i] = displayByteToFloat(table[floatToDisplayByte(p[i])]);
  }
  return planes;
}


function levelsCont(t, per) {
  const sIn = per.shadowInput, hIn = per.highlightInput;
  const span = hIn - sIn || 255;
  const x = (t - sIn) / span;
  const y = Math.sign(x) * Math.pow(Math.abs(x), 1 / (per.gamma || 1));
  return y * (per.highlightOutput - per.shadowOutput) + per.shadowOutput;
}
function levelsContToPlanes(ap, planes, n) {
  const ch = ap.channels || {};
  const own = [ch.r, ch.g, ch.b];
  const comp = ch.rgb || null;
  for (let c = 0; c < 3; c++) {
    const p = planes[c], o = own[c];
    for (let i = 0; i < n; i++) {
      const t = p[i] * 255;
      let v = o ? levelsCont(t, o) : t;
      if (comp) v = levelsCont(v, comp);
      p[i] = v / 255;
    }
  }
  return planes;
}



function colorBalanceToPlanes(ap, planes, n) {
  const S = ap.shadows.map(a => colorBalanceCurve('shadows', a));
  const M = ap.midtones.map(a => colorBalanceCurve('midtones', a));
  const H = ap.highlights.map(a => colorBalanceCurve('highlights', a));
  const at = (curve, x) => { if (x <= 0) return curve[0]; if (x >= 255) return curve[255]; const i = x | 0, f = x - i; return curve[i] * (1 - f) + curve[i + 1] * f; };
  for (let c = 0; c < 3; c++) {
    const p = planes[c];
    for (let i = 0; i < n; i++) p[i] = at(H[c], at(M[c], at(S[c], p[i] * 255))) / 255;
  }
  return planes;
}


function quantRunToPlanes(ap, planes, n) {
  const inB = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    inB[i * 4] = quant255(planes[0][i]);
    inB[i * 4 + 1] = quant255(planes[1][i]);
    inB[i * 4 + 2] = quant255(planes[2][i]);
    inB[i * 4 + 3] = 255;
  }
  const outB = applyAdjustment(inB, n, 1, ap);
  for (let c = 0; c < 3; c++) {
    const p = planes[c];
    for (let i = 0; i < n; i++) p[i] = outB[i * 4 + c] / 255;
  }
  return planes;
}


function mixAdjustment(planes, adj, l, width, height) {
  const opacity = (l.opacity ?? 255) / 255;
  const mask = l.mask && !l.mask.disabled ? l.mask : null;
  if (opacity >= 1 && !mask) { for (let c = 0; c < 3; c++) planes[c].set(adj[c]); return; }
  const mp = mask ? (l.nativePlanes && (l.nativePlanes[-2] || l.nativePlanes[-3])) : null;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    let cov = opacity;
    if (mask) {
      const mx = x - mask.left, my = y - mask.top;
      let mv = mask.defaultColor == null ? 1 : mask.defaultColor / 255;
      if (mp && mx >= 0 && my >= 0 && mx < mask.width && my < mask.height) mv = mp[my * mask.width + mx];
      if (mask.invert) mv = 1 - mv;
      cov *= mv;
    }
    if (cov >= 1) { for (let c = 0; c < 3; c++) planes[c][i] = adj[c][i]; continue; }
    if (cov <= 0) continue;
    for (let c = 0; c < 3; c++) {
      const v = planes[c][i];
      planes[c][i] = v + (adj[c][i] - v) * cov;
    }
  }
}

export function compositeFloat32(doc, width = doc.width, height = doc.height) {
  const reasons = [];
  if (doc.mode !== 3 || doc.depth !== 32) reasons.push('仅支持 32 位 RGB');
  for (const [index, l] of doc.layers.entries()) {
    if (l.group) { reasons.push(`图层${index}：组语义尚未接入`); continue; }
    if (l.hidden || l.opacity === 0) continue;
    if (l.adjustment && PS32_IGNORED_ADJ.has(l.adjustment.key)) continue;
    if (l.adjustment) {
      const ap = adjustmentRenderParams(l.adjustment);
      if (!ap) continue;
      const native = ap.type === 'channelMixer' || ap.type === 'exposure' || ap.type === 'colorBalance'
        || ap.type === 'levels' || FLOAT32_LUT_TYPES.has(ap.type) || FLOAT32_QUANT_TYPES.has(ap.type);
      if (!native) { reasons.push(`图层${index}：调整${l.adjustment.key}的 32 位口径未标定`); continue; }
      if (l.clipping) { reasons.push(`图层${index}：调整层剪贴尚未接入`); continue; }
      if ((l.blendMode || 'norm') !== 'norm') { reasons.push(`图层${index}：调整层的混合模式尚未接入`); continue; }
      if (l.mask && !l.mask.disabled && ((l.mask.feather || 0) > 0.2 || (l.mask.density != null && l.mask.density !== 255))) {
        reasons.push(`图层${index}：调整层蒙版羽化/浓度尚未接入`); continue;
      }
      if (l.mask && !l.mask.disabled && !(l.nativePlanes && (l.nativePlanes[-2] || l.nativePlanes[-3])) && l.mask.defaultColor == null) {
        reasons.push(`图层${index}：缺原生蒙版通道`); continue;
      }
      try {
        if (ap.type === 'channelMixer') { if (!ap.red || !ap.green || !ap.blue) throw new Error('缺通道系数'); }
        else if (ap.type === 'colorBalance') { if (ap.preserveLuminosity) throw new Error('LP 开的 32 位色彩平衡未标定'); }
        else if (ap.type === 'levels') { if (!ap.channels || !Object.keys(ap.channels).length) throw new Error('缺色阶通道'); }
        else if (ap.type === 'exposure' || FLOAT32_LUT_TYPES.has(ap.type)) buildAdjustmentLut(ap);
        else applyAdjustment(new Uint8ClampedArray([128, 128, 128, 255]), 1, 1, ap);
      } catch { reasons.push(`图层${index}：调整参数无法在 32 位口径下求值`); }
      continue;
    }
    if (l.fill || l.effects || l.vectorMask || l.vectorStroke || l.artboard || l.blendIf || l.channelsOff || l.knockout || l.clipping)
      reasons.push(`图层${index}：调整/效果/矢量/剪贴或高级混合尚未接入`);
    if (!MODES.has(l.blendMode || 'norm')) reasons.push(`图层${index}：混合模式${l.blendMode}`);
    if (l.mask && !l.mask.disabled && ((l.mask.feather || 0) > 0.2 || (l.mask.density != null && l.mask.density !== 255)))
      reasons.push(`图层${index}：蒙版羽化/浓度尚未接入`);
    if (l.decodeWarnings?.length) reasons.push(`图层${index}：通道解码不完整`);
    const p = l.nativePlanes;
    if (l.width > 0 && l.height > 0 && [0, 1, 2].some(c => !(p?.[c] instanceof Float32Array) || p[c].length !== l.width * l.height))
      reasons.push(`图层${index}：缺原生浮点通道或尺寸错误`);
  }
  if (reasons.length) return { supported: false, reasons };
  const n = width * height;
  const planes = Array.from({ length: 3 }, () => new Float32Array(n));
  const alpha = new Float32Array(n);
  for (const l of doc.layers) {
    if (l.adjustment) {
      const ap = adjustmentRenderParams(l.adjustment);
      if (!ap) continue;
      let adj = null;
      if (ap.type === 'channelMixer') {
        adj = Array.from({ length: 3 }, (_, c) => Float32Array.from(planes[c]));
        const rows = [ap.red, ap.green, ap.blue];
        for (let i = 0; i < n; i++) {
          const r = planes[0][i], g = planes[1][i], b = planes[2][i];
          for (let j = 0; j < 3; j++) {
            const row = rows[j] || { red: 0, green: 0, blue: 0, constant: 0 };
            adj[j][i] = r * (row.red / 100) + g * (row.green / 100) + b * (row.blue / 100) + (row.constant || 0) / 100;
          }
        }
      } else if (ap.type === 'exposure') {
        adj = exposureToPlanes(ap, Array.from({ length: 3 }, (_, c) => Float32Array.from(planes[c])), n);
      } else if (ap.useLegacy === true && ap.type === 'brightnessContrast') {
        adj = legacyBcToPlanes(ap, Array.from({ length: 3 }, (_, c) => Float32Array.from(planes[c])), n);
      } else if (FLOAT32_LUT_TYPES.has(ap.type)) {
        adj = lutInterpToPlanes(buildAdjustmentLut(ap), Array.from({ length: 3 }, (_, c) => Float32Array.from(planes[c])), n);
      } else if (ap.type === 'levels') {
        adj = levelsContToPlanes(ap, Array.from({ length: 3 }, (_, c) => Float32Array.from(planes[c])), n);
      } else if (ap.type === 'colorBalance') {
        adj = colorBalanceToPlanes(ap, Array.from({ length: 3 }, (_, c) => Float32Array.from(planes[c])), n);
      } else if (FLOAT32_QUANT_TYPES.has(ap.type)) {
        adj = quantRunToPlanes(ap, Array.from({ length: 3 }, (_, c) => Float32Array.from(planes[c])), n);
      } else continue;
      mixAdjustment(planes, adj, l, width, height);
      continue;
    }
    if (l.hidden || l.opacity === 0 || !(l.width > 0 && l.height > 0)) continue;
    const p = l.nativePlanes, opacity = ((l.opacity ?? 255) / 255) * ((l.fillOpacity ?? 255) / 255), mask = l.mask;
    for (let y = 0; y < l.height; y++) for (let x = 0; x < l.width; x++) {
      const dx = x + l.bounds.left, dy = y + l.bounds.top; if (dx < 0 || dy < 0 || dx >= width || dy >= height) continue;
      const si = y * l.width + x, di = dy * width + dx;
      let sa = (p[-1] ? p[-1][si] : 1) * opacity;
      if (mask && !mask.disabled) {
        const mx = mask.relative ? x - mask.left : dx - mask.left, my = mask.relative ? y - mask.top : dy - mask.top;
        const mp = p[-2] || p[-3]; let mv = mask.defaultColor == null ? 1 : mask.defaultColor / 255;
        if (mx >= 0 && my >= 0 && mx < mask.width && my < mask.height) { if (!mp) return { supported: false, reasons: ['缺原生蒙版通道'] }; mv = mp[my * mask.width + mx]; }
        sa *= mask.invert ? 1 - mv : mv;
      }
      if (!(sa > 0)) continue;
      const ba = alpha[di], ao = sa + ba * (1 - sa);
      for (let c = 0; c < 3; c++) {
        const cb = planes[c][di], cs = p[c][si];
        const b = blendSeparableChannel(l.blendMode || 'norm', cb, cs);
        planes[c][di] = ((1 - sa) * ba * cb + sa * ((1 - ba) * cs + ba * b)) / ao;
      }
      alpha[di] = ao;
    }
  }
  return { supported: true, planes, alpha, width, height };
}


export function floatCompositeRGBA(native) {
  if (!native.supported) throw new Error('缺可用 32 位浮点合成');
  const { width, height, planes, alpha } = native, data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = floatToDisplayByte(planes[0][i]);
    data[i * 4 + 1] = floatToDisplayByte(planes[1][i]);
    data[i * 4 + 2] = floatToDisplayByte(planes[2][i]);
    data[i * 4 + 3] = Math.round(Math.max(0, Math.min(1, alpha[i])) * 255);
  }
  return { data, width, height };
}

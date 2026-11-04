


















import { blendSeparableChannel, adjustmentRenderParams, gradientT } from './compose.js';
import { featherDensityPlane } from './mask-feather.js';
import { buildAdjustmentLut, applyAdjustment } from './adjust.js';
import { classicValue, gradientMidpoint } from './paint-fill.js';
import { buildTransform, labFloatToRgb8 } from './color-convert.js';
import { sRGBProfile, grayProfile } from './icc.js';
import { PS_GRAY_GAMMA } from './doc-mode.js';















export const GRAY_ADJ_OK = new Set(['nvrt', 'brit', 'CgEd', 'post', 'thrs', 'grdm']);












export const GRAY_ADJ_IGNORED = new Set(['phfl', 'blnc', 'selc', 'mixr', 'clrL', 'blwh', 'vibA', 'hue2', 'expA', 'curv', 'levl']);

const MODES = new Set(['norm', 'mul ', 'scrn', 'dark', 'lite', 'diff', 'smud', 'over', 'hLit', 'sLit']);



let defGrayXf = null;
function grayXfOf(profile) {
  const prof = profile && profile.colorSpace === 'GRAY' ? profile : grayProfile({ gamma: PS_GRAY_GAMMA });
  if (prof === grayProfile({ gamma: PS_GRAY_GAMMA })) {
    defGrayXf = defGrayXf || buildTransform(sRGBProfile(), prof, { intent: 0, bpc: true });
    return defGrayXf;
  }
  return buildTransform(sRGBProfile(), prof, { intent: 0, bpc: true });
}

function rgbToGray1(xf, r, g, b, out) {
  xf.eval([r / 255, g / 255, b / 255], out);
  return out[0];
}



function grayFillColor(l, max, xf) {
  const d = l && l.fill && l.fill.params && l.fill.params.desc && l.fill.params.desc['Clr '];
  if (!d) return null;
  if (d.__classID === 'Grsc' || d.__classID === 'GRYC') {
    const v = +d['Gry '];
    return Number.isFinite(v) ? Math.round(max * (1 - Math.max(0, Math.min(100, v)) / 100)) : null;
  }
  let rgb = null;
  if (d.__classID === 'RGBC') rgb = [+d['Rd  '], +d['Grn '], +d['Bl  ']];
  else if (d.__classID === 'LbCl' || d.__classID === 'LABC') { const o = [0, 0, 0]; labFloatToRgb8(+d['Lmnc'], +d['A   '], +d['B   '], o); rgb = o; }
  if (!rgb || !rgb.every(Number.isFinite)) return null;
  const t = [0];
  return Math.round(rgbToGray1(xf, Math.round(rgb[0]), Math.round(rgb[1]), Math.round(rgb[2]), t) * max);
}



function grayStopsOf(clrs, xf) {
  if (!Array.isArray(clrs) || clrs.length < 2) return null;
  const poss = [], vals = [];
  for (let k = 0; k < clrs.length; k++) {
    const st = clrs[k], c = st && st['Clr '];
    if (!c) return null;
    let g1 = null;
    if (c.__classID === 'Grsc' || c.__classID === 'GRYC') {
      const v = +c['Gry '];
      if (Number.isFinite(v)) g1 = 1 - Math.max(0, Math.min(100, v)) / 100;
    } else if (c.__classID === 'RGBC') {
      const t = [0];
      g1 = rgbToGray1(xf, Math.round(+c['Rd  ']), Math.round(+c['Grn ']), Math.round(+c['Bl  ']), t);
    } else if (c.__classID === 'LbCl' || c.__classID === 'LABC') {
      const o = [0, 0, 0], t = [0];
      labFloatToRgb8(+c['Lmnc'], +c['A   '], +c['B   '], o);
      g1 = rgbToGray1(xf, o[0], o[1], o[2], t);
    }
    if (g1 == null || !Number.isFinite(g1)) return null;
    poss.push(Number.isFinite(+st.Lctn) ? +st.Lctn / 4096 : k / (clrs.length - 1));
    vals.push([g1]);
  }
  return { poss, vals };
}



function grayGradientFill(l, width, height, max, xf) {
  const desc = l && l.fill && l.fill.params && l.fill.params.desc;
  const grad = desc && desc.Grad;
  if (!grad || !Array.isArray(grad.Clrs) || grad.Clrs.length < 2) return null;
  const method = desc.gradientsInterpolationMethod;
  const mk = method && typeof method === 'object' ? method.value : method;
  let kind = mk ? String(mk).trim() : 'Gcls';
  if (kind === 'Stri') kind = 'Gcls';
  if (kind !== 'Gcls') return null;
  const trns = Array.isArray(grad.Trns) ? grad.Trns : [];
  for (const t of trns) { const o = t && t.Opct; const v = o && typeof o === 'object' ? +o.value : +o; if (Number.isFinite(v) && Math.round(v) !== 100) return null; }
  const st = grayStopsOf(grad.Clrs, xf);
  if (!st) return null;
  const uv = (v, d = 0) => v && typeof v === 'object' ? (Number.isFinite(+v.value) ? +v.value : d) : (Number.isFinite(+v) ? +v : d);
  const smooth = Math.max(0, Math.min(1, uv(desc.Grad && desc.Grad.Intr, 4096) / 4096));
  const mids = grad.Clrs.map(s => Number.isFinite(+s.Mdpn) ? +s.Mdpn / 100 : 0.5);
  const N = 4096, lut = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    const t = k / (N - 1);
    let i = 0; while (i < st.poss.length - 2 && t > st.poss[i + 1]) i++;
    const h = st.poss[i + 1] - st.poss[i];
    let f = h > 1e-9 ? Math.max(0, Math.min(1, (t - st.poss[i]) / h)) : 1;
    f = gradientMidpoint(f, mids[(i + 1) % mids.length]);
    lut[k] = classicValue(st.vals, st.poss, i, f, smooth)[0] * max;
  }
  const rawScale = uv(desc['Scl '], 100), scale = Math.max(.01, (Math.abs(rawScale) > 1000 ? rawScale / 100 : rawScale) / 100);
  const T = gradientT(desc, width, height, scale, uv(desc.Ofst && desc.Ofst.Hrzn, 0) / 100 * width, uv(desc.Ofst && desc.Ofst.Vrtc, 0) / 100 * height);
  return { lut, T };
}




function buildGrayGradientMapLut(ap, xf) {
  if (ap.method === 'Smoo') return null;
  const clrs = (ap.stops || []).map(s => ({ 'Clr ': { __classID: 'RGBC', 'Rd  ': s.color[0], 'Grn ': s.color[1], 'Bl  ': s.color[2] }, Lctn: s.position * 4096, Mdpn: (s.midpoint == null ? 0.5 : s.midpoint) * 100 }));
  const st = grayStopsOf(clrs, xf);
  if (!st) return null;
  const N = 256, lut = new Float32Array(N);
  for (let k = 0; k < N; k++) {
    let t = k / (N - 1);
    if (ap.reverse) t = 1 - t;
    let i = 0; while (i < st.poss.length - 2 && t > st.poss[i + 1]) i++;
    const h = st.poss[i + 1] - st.poss[i];
    let f = h > 1e-9 ? Math.max(0, Math.min(1, (t - st.poss[i]) / h)) : 1;
    f = gradientMidpoint(f, (ap.stops[(i + 1) % ap.stops.length].midpoint == null) ? 0.5 : ap.stops[(i + 1) % ap.stops.length].midpoint);
    lut[k] = classicValue(st.vals, st.poss, i, f, 1)[0];
  }
  return lut;
}

export function compositeGray(doc, width = doc.width, height = doc.height, opts = {}) {
  const reasons = [];
  if (doc.mode !== 1 || ![8, 16].includes(doc.depth)) reasons.push('仅支持 8/16 位灰度（mode 1）；双色调/位图未接入');
  const xf = grayXfOf(opts.profile);
  for (const [index, l] of doc.layers.entries()) {
    if (l.group) {


      const gm = l.mask && !l.mask.disabled ? l.mask : null;
      const gmOk = !gm || !!(l.nativePlanes?.[-2] || l.nativePlanes?.[-3]);
      const gkey = l.group.blendKey || 'pass';
      const GROUP_OK = new Set(['pass', 'norm', 'mul ', 'scrn', 'dark', 'lite', 'diff', 'over', 'smud', 'sLit', 'hLit', 'vLit', 'lLit', 'pLit', 'hMix', 'idiv', 'lbrn', 'lddg', 'fsub', 'fdiv']);
      const passthrough = l.group.type !== 3 && GROUP_OK.has(gkey) && !l.effects && !l.vectorMask && !l.artboard && gmOk;
      if (l.group.type !== 3 && !passthrough) reasons.push(`图层${index}：组语义尚未接入（仅直通/普通混合组）`);
      continue;
    }
    if (l.hidden || l.opacity === 0) continue;
    if (l.adjustment) {
      if (GRAY_ADJ_IGNORED.has(l.adjustment.key)) continue;
      if (!GRAY_ADJ_OK.has(l.adjustment.key)) reasons.push(`图层${index}：调整${l.adjustment.key}尚未接入（灰度语义待 PS 真值标定）`);
      else if (l.adjustment.key === 'grdm' && adjustmentRenderParams(l.adjustment)?.method === 'Smoo') reasons.push(`图层${index}：渐变映射的「平滑」方法尚未接入`);
      else if (l.adjustment.key === 'grdm' && !adjustmentRenderParams(l.adjustment)) reasons.push(`图层${index}：渐变映射参数无法解析`);
      else if (l.adjustment.key === 'curv' && !adjustmentRenderParams(l.adjustment)) reasons.push(`图层${index}：曲线参数无法解析`);
      else if (l.adjustment.key === 'levl' && !adjustmentRenderParams(l.adjustment)) reasons.push(`图层${index}：色阶参数无法解析`);
      else if (['brit', 'CgEd'].includes(l.adjustment.key) && !adjustmentRenderParams(l.adjustment)) reasons.push(`图层${index}：亮度/对比度参数无法解析`);
      else if (l.adjustment.key === 'post' && !adjustmentRenderParams(l.adjustment)) reasons.push(`图层${index}：色调分离参数无法解析`);
      else if (l.adjustment.key === 'thrs' && !adjustmentRenderParams(l.adjustment)) reasons.push(`图层${index}：阈值参数无法解析`);
      else if (l.mask && !l.mask.disabled && l.mask.width > 0 && l.mask.height > 0 && !(l.nativePlanes?.[-2] || l.nativePlanes?.[-3])) reasons.push(`图层${index}：调整层缺原生蒙版通道`);
    }
    if (l.fill) {
      const fmax = doc.depth === 16 ? 65535 : 255;
      if (l.fill.params && l.fill.params.desc && l.fill.params.desc.Grad) {
        if (!grayGradientFill(l, doc.width, doc.height, fmax, xf)) reasons.push(`图层${index}：渐变填充无法解析（仅经典法 + 不透明色标 + Grsc/RGBC/LbCl 色标）`);
      } else if (grayFillColor(l, fmax, xf) == null) reasons.push(`图层${index}：填充色无法解析（需 Grsc 或 RGBC/LbCl）`);
    }
    if (l.effects || l.vectorMask || l.vectorStroke || l.artboard || l.blendIf || l.channelsOff || l.knockout) reasons.push(`图层${index}：效果/矢量/剪贴或高级混合尚未接入`);
    if (!MODES.has(l.blendMode || 'norm')) reasons.push(`图层${index}：混合模式${l.blendMode}`);
    if (l.mask && !l.mask.disabled && (l.mask.feather || 0) > 0.2 && !(l.nativePlanes?.[-2] || l.nativePlanes?.[-3])) reasons.push(`图层${index}：羽化蒙版缺原生通道`);
    if (l.decodeWarnings?.length) reasons.push(`图层${index}：通道解码不完整`);
    const p = l.nativePlanes;
    const Type = doc.depth === 16 ? Uint16Array : Uint8Array;
    if (l.width > 0 && l.height > 0 && (!(p?.[0] instanceof Type) || p[0].length !== l.width * l.height || (p?.[-1] && (!(p[-1] instanceof Type) || p[-1].length !== l.width * l.height)))) reasons.push(`图层${index}：缺原生灰度通道或类型/尺寸错误`);
  }
  if (reasons.length) return { supported: false, reasons };
  const max = doc.depth === 16 ? 65535 : 255, Type = doc.depth === 16 ? Uint16Array : Uint8Array, n = width * height;
  const plane = new Type(n).fill(max), alpha = new Type(n);
  let baseCov = null;

  const groupSpans = [], spanByEnd = new Map(), spanByHead = new Map(), skipGroup = new Set();
  for (let i = 0; i < doc.layers.length; i++) {
    const g = doc.layers[i].group;
    if (!g || g.type !== 3) continue;
    let depth = 1;
    for (let j = i + 1; j < doc.layers.length; j++) {
      const gj = doc.layers[j].group;
      if (!gj) continue;
      if (gj.type === 3) depth++;
      else if (gj.type === 1 || gj.type === 2) {
        depth--;
        if (depth === 0) {
          const head = doc.layers[j], m = head.mask && !head.mask.disabled ? head.mask : null;
          const key = head.group.blendKey || 'pass', op = head.opacity ?? 255;
          const mode = key === 'pass' ? (op === 255 ? 'flatten' : 'passop') : 'isol';
          const span = { end: i, head: j, headLayer: head, mask: m, mp: head.nativePlanes?.[-2] || head.nativePlanes?.[-3] || null,
            mode, key, opacity: op, hidden: !!head.hidden, before: null };
          groupSpans.push(span); spanByEnd.set(i, span); spanByHead.set(j, span);
          if (mode === 'isol' || span.hidden) for (let k = i + 1; k <= j; k++) skipGroup.add(k);
          break;
        }
      }
    }
  }
  const featherCache = new WeakMap();
  const featherPlane = (mask, mp, layer) => {
    if (!mp || !((mask.feather || 0) > 0.2)) return null;
    const hit = featherCache.get(mask);
    if (hit && hit.width === width && hit.height === height) return hit;
    const g = new Uint8Array(mask.width * mask.height);
    if (max === 255) g.set(mp.subarray(0, g.length));
    else for (let i = 0; i < g.length; i++) g[i] = Math.round(mp[i] * 255 / max);
    const res = featherDensityPlane({ gray: g, width: mask.width, height: mask.height, top: mask.top, left: mask.left,
      defaultColor: mask.defaultColor, relative: !!mask.relative, layerTop: layer?.bounds?.top || 0, layerLeft: layer?.bounds?.left || 0 },
      { top: 0, left: 0, width, height }, mask.feather, 255);
    featherCache.set(mask, res);
    return res;
  };
  const spanMaskAt = (g, dx, dy) => {
    if (!g.mask) return 1;
    const fp = featherPlane(g.mask, g.mp, g.headLayer);
    if (fp) {
      let v = fp.gray[dy * width + dx] / 255;
      if (g.mask.invert) v = 1 - v;
      const gd = g.mask.density == null ? 255 : g.mask.density;
      if (gd < 255) v = 1 - (1 - v) * gd / 255;
      return v;
    }
    const mx = dx - g.mask.left, my = dy - g.mask.top;
    let v = g.mask.defaultColor != null ? g.mask.defaultColor / 255 : 1;
    if (mx >= 0 && my >= 0 && mx < g.mask.width && my < g.mask.height && g.mp) v = g.mp[my * g.mask.width + mx] / max;
    if (g.mask.invert) v = 1 - v;
    const gd = g.mask.density == null ? 255 : g.mask.density;
    if (gd < 255) v = 1 - (1 - v) * gd / 255;
    return v;
  };
  const groupMaskAt = (index, dx, dy) => {
    let mv = 1;
    for (const g of groupSpans) { if (!g.mask || index <= g.end || index >= g.head) continue; mv *= spanMaskAt(g, dx, dy); }
    return mv;
  };
  for (let layerIndex = 0; layerIndex < doc.layers.length; layerIndex++) {
    const l = doc.layers[layerIndex];
    const span = spanByEnd.get(layerIndex);
    if (span && span.hidden) continue;
    if (span && span.mode === 'passop') { span.before = { plane: plane.slice(), alpha: alpha.slice() }; continue; }
    if (span && span.mode === 'isol') {
      const sub = compositeGray(Object.assign({}, doc, { layers: doc.layers.slice(span.end + 1, span.head) }), width, height, opts);
      if (!sub.supported) return { supported: false, reasons: ['隔离组内层无法原生合成：' + (sub.reasons ? sub.reasons[0] : '')] };
      const op = span.opacity / 255;
      if (!(op > 0)) continue;
      for (let i = 0; i < n; i++) {
        const sa = sub.alpha[i] / max * op * spanMaskAt(span, i % width, (i / width) | 0);
        if (!(sa > 0)) continue;
        const ba = alpha[i] / max, ao = sa + ba * (1 - sa);
        const cb = plane[i] / max, cs = sub.plane[i] / max;
        const b = (span.key === 'norm' || span.key === 'pass') ? cs : blendSeparableChannel(span.key, cb, cs);
        plane[i] = Math.round(max * ((1 - sa) * ba * cb + sa * ((1 - ba) * cs + ba * b)) / ao);
        alpha[i] = Math.round(ao * max);
      }
      continue;
    }
    const headSpan = spanByHead.get(layerIndex);
    if (headSpan && headSpan.mode === 'passop' && headSpan.before) {
      const b = headSpan.before, op = headSpan.opacity / 255;
      for (let i = 0; i < n; i++) {
        const ba = b.alpha[i] / max, ca = alpha[i] / max, oa = ba * (1 - op) + ca * op;
        if (!(oa > 0)) { plane[i] = max; alpha[i] = 0; continue; }
        plane[i] = Math.round((b.plane[i] * ba * (1 - op) + plane[i] * ca * op) / oa);
        alpha[i] = Math.round(oa * max);
      }
    }
    if (skipGroup.has(layerIndex)) continue;
    if (l.group) continue;
    if (l.hidden || l.opacity === 0) continue;
    if (l.adjustment) {
      if (GRAY_ADJ_IGNORED.has(l.adjustment.key)) continue;
      const ap = adjustmentRenderParams(l.adjustment);
      const key = l.adjustment.key;

      const adjOp = (l.opacity ?? 255) / 255, adjMask = l.mask && !l.mask.disabled ? l.mask : null, adjBlend = l.blendMode || 'norm';
      const adjClip = l.clipping ? baseCov : null;
      if (l.clipping && !adjClip) return { supported: false, reasons: [`图层${doc.layers.indexOf(l)}：剪贴调整层缺少可裁剪的基底像素层`] };
      const gmApply = groupSpans.some(g => layerIndex > g.end && layerIndex < g.head);
      const before = (adjOp !== 1 || adjMask || adjBlend !== 'norm' || adjClip || gmApply) ? plane.slice() : null;
      if (key === 'nvrt') {
        for (let i = 0; i < n; i++) plane[i] = max - plane[i];
      } else if (key === 'curv') {
        const lut = buildAdjustmentLut(ap).r;
        for (let i = 0; i < n; i++) plane[i] = lut[Math.round(plane[i] * 255 / max)] * max / 255;
      } else if (key === 'levl') {
        const ch = (ap.channels && (ap.channels.rgb || ap.channels.r)) || {};
        const lut = new Uint8Array(256);
        const sin = ch.shadowInput ?? 0, hin = ch.highlightInput ?? 255, gamma = ch.gamma ?? 1, sout = ch.shadowOutput ?? 0, hout = ch.highlightOutput ?? 255;
        for (let i = 0; i < 256; i++) {
          let v = hin > sin ? Math.min(1, Math.max(0, (i - sin) / (hin - sin))) : 0;
          if (gamma !== 1) v = Math.pow(v, 1 / gamma);
          lut[i] = Math.max(0, Math.min(255, Math.round(v * (hout - sout) + sout)));
        }
        for (let i = 0; i < n; i++) plane[i] = lut[Math.round(plane[i] * 255 / max)] * max / 255;
      } else if (key === 'brit' || key === 'CgEd') {

        const ramp = new Uint8ClampedArray(256 * 4);
        for (let i = 0; i < 256; i++) { const q = i * 4; ramp[q] = i; ramp[q + 1] = i; ramp[q + 2] = i; ramp[q + 3] = 255; }
        const outAdj = applyAdjustment(ramp, 256, 1, { type: 'brightnessContrast', brightness: ap.brightness, contrast: ap.contrast, meanValue: ap.meanValue, useLegacy: ap.useLegacy });
        if (doc.depth === 16) {

          const at = v => { const x = Math.max(0, Math.min(255, v)); const i = Math.min(254, Math.floor(x)), f = x - i; return outAdj[i * 4] + (outAdj[i * 4 + 4] - outAdj[i * 4]) * f; };
          for (let i = 0; i < n; i++) plane[i] = at(plane[i] * 255 / max) * max / 255;
        } else {
          for (let i = 0; i < n; i++) plane[i] = outAdj[Math.round(plane[i]) * 4] * max / 255;
        }
      } else if (key === 'post') {
        const lut = buildAdjustmentLut(ap).r;
        if (doc.depth === 16) {


          const lv = ap.levels;
          const bin = v => Math.min(lv - 1, Math.floor((v + 0.5) * lv / (max + 1)));
          for (let i = 0; i < n; i++) plane[i] = bin(plane[i]) * (max / (lv - 1));
        } else {
          for (let i = 0; i < n; i++) plane[i] = lut[Math.round(plane[i])] * max / 255;
        }
      } else if (key === 'thrs') {

        for (let i = 0; i < n; i++) plane[i] = (plane[i] * 255 / max >= ap.level) ? max : 0;
      } else if (key === 'grdm') {
        const lut = buildGrayGradientMapLut(ap, xf);
        if (!lut) return { supported: false, reasons: ['渐变映射参数无法解析或为平滑方法'] };
        for (let i = 0; i < n; i++) {
          const t = plane[i] / max;
          plane[i] = Math.round(lut[Math.max(0, Math.min(255, Math.round(t * 255)))] * max);
        }
      }
      if (before) {
        const amp = l.nativePlanes?.[-2] || l.nativePlanes?.[-3] || null;
        const md = adjMask && adjMask.defaultColor != null ? adjMask.defaultColor / 255 : 1;
        const afp = adjMask ? featherPlane(adjMask, amp, l) : null;
        for (let i = 0; i < n; i++) {
          let mv = 1;
          if (adjMask) {
            const dx = i % width, dy = (i / width) | 0;
            if (afp) mv = afp.gray[dy * width + dx] / 255;
            else {
              const mx = dx - adjMask.left, my = dy - adjMask.top;
              mv = (mx >= 0 && my >= 0 && mx < adjMask.width && my < adjMask.height && amp) ? amp[my * adjMask.width + mx] / max : md;
            }
            if (adjMask.invert) mv = 1 - mv;
            const ad = adjMask.density == null ? 255 : adjMask.density;
            if (ad < 255) mv = 1 - (1 - mv) * ad / 255;
          }
          const eff = adjOp * mv * (adjClip ? adjClip(i % width, (i / width) | 0) : 1) * groupMaskAt(layerIndex, i % width, (i / width) | 0);
          if (eff >= 1 && adjBlend === 'norm') continue;
          const cb = before[i] / max, cs = plane[i] / max;
          const blended = Math.round(blendSeparableChannel(adjBlend, cb, cs) * max);
          plane[i] = Math.round(before[i] + (blended - before[i]) * eff);
        }
      }
      continue;
    }
    let ll = l;
    if (l.fill) {
      let np = null;
      if (l.fill.params && l.fill.params.desc && l.fill.params.desc.Grad) {
        const gf = grayGradientFill(ll, width, height, max, xf);
        if (!gf) return { supported: false, reasons: [`图层${doc.layers.indexOf(l)}：渐变填充无法解析`] };
        np = { 0: new Type(n), [-1]: new Type(n).fill(max) };
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const t = gf.T(x, y), qi = Math.max(0, Math.min(4095, Math.round(t * 4095)));
          np[0][y * width + x] = Math.round(gf.lut[qi]);
        }
      } else {
        const fc = grayFillColor(ll, max, xf);
        if (fc == null) return { supported: false, reasons: [`图层${doc.layers.indexOf(l)}：填充色无法解析`] };
        np = { 0: new Type(n).fill(fc), [-1]: new Type(n).fill(max) };
      }
      if (l.nativePlanes?.[-2]) np[-2] = l.nativePlanes[-2];
      if (l.nativePlanes?.[-3]) np[-3] = l.nativePlanes[-3];
      ll = { ...l, width, height, bounds: { top: 0, left: 0, bottom: height, right: width }, nativePlanes: np };
    }
    if (!(ll.width > 0 && ll.height > 0)) continue;
    const p = ll.nativePlanes, opacity = ((ll.opacity ?? 255) / 255) * ((ll.fillOpacity ?? 255) / 255), mask = ll.mask;
    const lfp = mask && !mask.disabled ? featherPlane(mask, p[-2] || p[-3], ll) : null;
    for (let y = 0; y < ll.height; y++) for (let x = 0; x < ll.width; x++) {
      const dx = x + ll.bounds.left, dy = y + ll.bounds.top;
      if (dx < 0 || dy < 0 || dx >= width || dy >= height) continue;
      const si = y * ll.width + x, di = dy * width + dx;
      let sa = (p[-1] ? p[-1][si] / max : 1) * opacity;
      if (mask && !mask.disabled) {
        const mx = mask.relative ? x - mask.left : dx - mask.left, my = mask.relative ? y - mask.top : dy - mask.top;
        let mv;
        if (lfp) mv = lfp.gray[dy * width + dx] / 255;
        else {
          const mp = p[-2] || p[-3];
          mv = mask.defaultColor == null ? 1 : mask.defaultColor / 255;
          if (mx >= 0 && my >= 0 && mx < mask.width && my < mask.height) { if (!mp) return { supported: false, reasons: ['缺原生蒙版通道'] }; mv = mp[my * mask.width + mx] / max; }
        }
        if (mask.invert) mv = 1 - mv;
        const ld = mask.density == null ? 255 : mask.density;
        if (ld < 255) mv = 1 - (1 - mv) * ld / 255;
        sa *= mv;
      }
      sa *= groupMaskAt(layerIndex, dx, dy);
      if (ll.clipping) { if (!baseCov) return { supported: false, reasons: ['剪贴像素层缺少可裁剪的基底像素层'] }; sa *= baseCov(dx, dy); }
      if (!(sa > 0)) continue;
      const ba = alpha[di] / max, ao = sa + ba * (1 - sa);
      const cb = plane[di] / max, cs = p[0][si] / max;
      const b = blendSeparableChannel(ll.blendMode || 'norm', cb, cs);
      plane[di] = Math.round(max * ((1 - sa) * ba * cb + sa * ((1 - ba) * cs + ba * b)) / ao);
      alpha[di] = Math.round(ao * max);
    }
    if (!ll.clipping) {
      const bL = ll.bounds.left, bT = ll.bounds.top, bW = ll.width, bH = ll.height, bA = p[-1] || null;
      baseCov = (dx, dy) => { const x = dx - bL, y = dy - bT; if (x < 0 || y < 0 || x >= bW || y >= bH) return 0; return bA ? bA[y * bW + x] / max : 1; };
    }
  }
  return { supported: true, plane, alpha, width, height, depth: doc.depth, max };
}



export function grayCompositeRGBA(native) {
  if (!native.supported) throw new Error('缺可用原生灰度合成');
  const { width, height, plane, alpha, max } = native;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const v = max === 255 ? plane[i] : Math.round(plane[i] * 255 / max);
    data[i * 4] = v; data[i * 4 + 1] = v; data[i * 4 + 2] = v;
    data[i * 4 + 3] = max === 255 ? alpha[i] : Math.round(alpha[i] * 255 / max);
  }
  return { data, width, height };
}


export function sampleGray(native, x, y, size = 1) {
  if (!native?.supported) return null;
  x = Math.floor(x); y = Math.floor(y);
  const half = Math.floor(size / 2), sum = [0]; let weight = 0;
  for (let dy = -half; dy <= half; dy++) for (let dx = -half; dx <= half; dx++) {
    const xx = x + dx, yy = y + dy;
    if (xx < 0 || yy < 0 || xx >= native.width || yy >= native.height) continue;
    const i = yy * native.width + xx, a = native.alpha[i] / native.max;
    if (!a) continue;
    sum[0] += (1 - native.plane[i] / native.max) * 100 * a; weight += a;
  }
  return weight ? sum.map(v => v / weight) : (x >= 0 && y >= 0 && x < native.width && y < native.height) ? [0] : null;
}

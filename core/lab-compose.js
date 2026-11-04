











import { blendSeparableChannel, adjustmentRenderParams, gradientT } from './compose.js';
import { buildAdjustmentLut } from './adjust.js';
import { colorBalanceCurve } from './color-balance-curves.js';
import { buildGradientLut, classicValue, gradientMidpoint } from './paint-fill.js';
import { buildTransform } from './color-convert.js';
import { sRGBProfile, labProfile } from './icc.js';
import { labFloatToRgb8 } from './color-convert.js';
import { featherDensityPlane } from './mask-feather.js';

const MODES = new Set(['norm', 'mul ', 'scrn', 'dark', 'lite', 'diff', 'smud', 'over', 'hLit', 'sLit']);


const LAB_L_ONLY = new Set(['mul ']);
const NORM = [255, 127, 127];
const BIAS = [0, 128, 128];

const LAB_ADJ_IGNORED = new Set(['expA', 'blwh', 'mixr', 'selc', 'vibA']);



const LAB_ADJ_IGNORED_EXTRA = new Set(['levl']);

const LAB_ADJ_BLEND = new Set(['norm', 'mul ']);







const HUE2_B = (4 * 0.659 - 1.3317) / 60;
const HUE2_A = (0.659 - 30 * HUE2_B) / 900;
const hue2Delta = s => s * (HUE2_B + HUE2_A * Math.abs(s));
const squarePerim = (x, y) => {
  if (Math.abs(x) >= Math.abs(y)) return x >= 0 ? y / Math.abs(x) : 4 - y / Math.abs(x);
  return y >= 0 ? 2 - x / y : 6 - x / y;
};
const squarePoint = p => p < 1 ? [1, p] : p < 3 ? [2 - p, 1] : p < 5 ? [-1, 4 - p] : p < 7 ? [p - 6, -1] : [1, p - 8];


function labGradientLut(ap) {
  const xf = buildTransform(sRGBProfile(), labProfile(), { intent: 0, bpc: true });
  const b = [0, 0, 0];
  const colors = ap.stops.map(st => {
    xf.eval([st.color[0] / 255, st.color[1] / 255, st.color[2] / 255], b);
    return { pos: st.position, color: [b[0] * 255, b[1] * 255, b[2] * 255] };
  });
  return buildGradientLut({ colors, method: 'classic', smoothness: 1, size: 4096 });
}


const LAB_FILL_CLASSES = new Set(['LbCl', 'LABC']);
function labFillColor(l) {
  const c = l && l.fill && l.fill.params && l.fill.params.desc && l.fill.params.desc['Clr '];
  if (!c || !LAB_FILL_CLASSES.has(c.__classID)) return null;
  const L = +c['Lmnc'], A = +c['A   '], B = +c['B   '];
  return [L, A, B].every(Number.isFinite) ? [L, A, B] : null;
}
const labHueSat = ap => {
  if (!ap || ap.type !== 'hueSaturation' || ap.colorize) return null;
  for (const k of ['reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas']) {
    const r = ap[k];
    if (r && (r.hue || r.saturation || r.lightness)) return null;
  }
  return { hue: ap.hue || 0, sat: 1 + (ap.saturation || 0) / 100, lit: (ap.lightness || 0) / 100 };
};

const truncByte = v => v < 0 ? -Math.floor(-v) : Math.floor(v);
const ss5 = x => { const c = Math.max(0, Math.min(1, x)); return c * c * c * (c * (c * 6 - 15) + 10); };












const BLNC_TAIL = 0.0178;
const blncGate = L => L <= 64 ? 1 : L < 96 ? 1 - ss5((L - 64) / 32) : L < 128 ? BLNC_TAIL * (128 - L) / 32 : 0;
const labBlnc = ap => {
  if (!ap || ap.type !== 'colorBalance') return null;
  const s = ap.shadows, m = ap.midtones, h = ap.highlights;
  if (!s || !m || !h || s.length !== 3 || m.length !== 3 || h.length !== 3) return null;
  const z = v => !Number.isFinite(+v) || +v === 0;
  if (!(z(s[0]) && z(s[1]) && z(m[1]) && z(m[2]) && h.every(z))) return null;
  const v = +s[2] || 0;
  if (v === 0) return { noop: true };
  if (v < 0 || v > 100 || !z(m[0]) || ap.preserveLuminosity) return null;
  return { v };
};



let gradLabXf = null;
function labGradientFill(l, width, height) {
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
  const uv = (v, d = 0) => v && typeof v === 'object' ? (Number.isFinite(+v.value) ? +v.value : d) : (Number.isFinite(+v) ? +v : d);
  const poss = [], vals = [];
  for (let k = 0; k < grad.Clrs.length; k++) {
    const st = grad.Clrs[k], c = st && st['Clr '];
    if (!c) return null;
    let lab3 = null;
    if (c.__classID === 'LbCl' || c.__classID === 'LABC') {
      const L = +c['Lmnc'], A = +c['A   '], B = +c['B   '];
      if ([L, A, B].every(Number.isFinite)) lab3 = [L / 100, A / 127, B / 127];
    } else if (c.__classID === 'RGBC') {
      gradLabXf = gradLabXf || buildTransform(sRGBProfile(), labProfile(), { intent: 0, bpc: true });
      const out = [0, 0, 0];
      gradLabXf.eval([+c['Rd  '] / 255, +c['Grn '] / 255, +c['Bl  '] / 255], out);
      lab3 = [out[0], (out[1] * 255 - 128) / 127, (out[2] * 255 - 128) / 127];
    }
    if (!lab3) return null;
    poss.push(Number.isFinite(+st.Lctn) ? +st.Lctn / 4096 : k / (grad.Clrs.length - 1));
    vals.push(lab3);
  }
  const smooth = Math.max(0, Math.min(1, uv(grad.Intr, 4096) / 4096));
  const mids = grad.Clrs.map(st => Number.isFinite(+st.Mdpn) ? +st.Mdpn / 100 : 0.5);
  const N = 4096, lut = new Float32Array(N * 3);
  for (let k = 0; k < N; k++) {
    const t = k / (N - 1); let i = 0; while (i < poss.length - 2 && t > poss[i + 1]) i++;
    const h = poss[i + 1] - poss[i]; let f = h > 1e-9 ? Math.max(0, Math.min(1, (t - poss[i]) / h)) : 1;
    f = gradientMidpoint(f, mids[(i + 1) % mids.length]);
    const v = classicValue(vals, poss, i, f, smooth);
    lut[k * 3] = v[0]; lut[k * 3 + 1] = v[1]; lut[k * 3 + 2] = v[2];
  }
  const rawScale = uv(desc['Scl '], 100), scale = Math.max(.01, (Math.abs(rawScale) > 1000 ? rawScale / 100 : rawScale) / 100);
  const T = gradientT(desc, width, height, scale, uv(desc.Ofst && desc.Ofst.Hrzn, 0) / 100 * width, uv(desc.Ofst && desc.Ofst.Vrtc, 0) / 100 * height);
  return { lut, T };
}

export function compositeLab(doc, width = doc.width, height = doc.height) {
  const reasons = [];
  if (doc.mode !== 9 || ![8, 16].includes(doc.depth)) reasons.push('仅支持 8/16 位 Lab');
  for (const [index, l] of doc.layers.entries()) {
    if (l.group) {


      const gm = l.mask && !l.mask.disabled ? l.mask : null;
      const gmOk = !gm || !!(l.nativePlanes?.[-2] || l.nativePlanes?.[-3]);
      const key = l.group.blendKey || 'pass';



      const simple = l.group.type !== 3 && (key === 'pass' || key === 'norm')
        && !l.effects && !l.vectorMask && !l.artboard && gmOk;
      if (l.group.type !== 3 && !simple) reasons.push(`图层${index}：组语义尚未接入（仅直通/普通混合组）`);
      continue;
    }
    if (l.hidden || l.opacity === 0) continue;



    if (l.adjustment && (LAB_ADJ_IGNORED.has(l.adjustment.key) || LAB_ADJ_IGNORED_EXTRA.has(l.adjustment.key))) {  }
    else if (l.adjustment && l.adjustment.key !== 'nvrt'
      && !(l.adjustment.key === 'curv' && adjustmentRenderParams(l.adjustment)?.type === 'curves')
      && !(l.adjustment.key === 'hue2' && labHueSat(adjustmentRenderParams(l.adjustment)))
      && !(l.adjustment.key === 'blnc' && doc.depth === 8 && labBlnc(adjustmentRenderParams(l.adjustment)))
      && !(l.adjustment.key === 'post' && adjustmentRenderParams(l.adjustment)?.type === 'posterize')
      && !(['brit', 'CgEd'].includes(l.adjustment.key) && adjustmentRenderParams(l.adjustment)?.type === 'brightnessContrast')
      && !(l.adjustment.key === 'thrs' && adjustmentRenderParams(l.adjustment)?.type === 'threshold')
      && !(l.adjustment.key === 'grdm' && adjustmentRenderParams(l.adjustment)?.type === 'gradientMap'
        && adjustmentRenderParams(l.adjustment)?.method !== 'Smoo'))
      reasons.push(`图层${index}：调整${l.adjustment.key}尚未接入`);
    else if (!l.adjustment && ((l.fill && (!labFillColor(l) && !(l.fill.params && l.fill.params.desc && l.fill.params.desc.Grad)
      || (l.blendMode || 'norm') !== 'norm'))
      || l.effects || l.vectorMask || l.vectorStroke || l.artboard || l.blendIf || l.channelsOff || l.knockout))
      reasons.push(`图层${index}：效果/矢量/剪贴或高级混合尚未接入（Lab 填充仅接 normal）`);
    if (!l.adjustment && l.fill && labFillColor(l) && l.mask && !l.mask.disabled
      && !(l.nativePlanes?.[-2] || l.nativePlanes?.[-3]))
      reasons.push(`图层${index}：填充层缺原生蒙版通道`);
    else if (l.adjustment && (!(((l.blendMode || 'norm') === 'norm')
      || ((l.blendMode === 'mul ') && l.adjustment.key === 'nvrt')) || (l.fillOpacity ?? 255) !== 255))
      reasons.push(`图层${index}：调整层的混合/填充不透明尚未接入（Lab 仅反相支持正片叠底）`);
    else if (l.adjustment && l.mask && !l.mask.disabled && l.mask.width > 0 && l.mask.height > 0 && !(l.nativePlanes?.[-2] || l.nativePlanes?.[-3]))
      reasons.push(`图层${index}：调整层缺原生蒙版通道`);
    if (!MODES.has(l.blendMode || 'norm')) reasons.push(`图层${index}：混合模式${l.blendMode}`);
    if (l.mask && !l.mask.disabled && (l.mask.feather || 0) > 0.2
      && !(l.nativePlanes?.[-2] || l.nativePlanes?.[-3]))
      reasons.push(`图层${index}：羽化蒙版缺原生通道`);
    if (l.decodeWarnings?.length) reasons.push(`图层${index}：通道解码不完整`);
    const p = l.nativePlanes;
    if (l.width > 0 && l.height > 0 && [0, 1, 2].some(c => !(p?.[c] instanceof (doc.depth === 16 ? Uint16Array : Uint8Array)) || p[c].length !== l.width * l.height))
      reasons.push(`图层${index}：缺原生 Lab 通道或尺寸错误`);
  }
  if (reasons.length) return { supported: false, reasons };
  const n = width * height;

  const pmax = doc.depth === 16 ? 65535 : 255;
  const NORM16 = [pmax, 127 * pmax / 255, 127 * pmax / 255], BIAS16 = [0, 128 * pmax / 255, 128 * pmax / 255];
  const planes = Array.from({ length: 3 }, () => new Float32Array(n));
  const alpha = new Float32Array(n);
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







          const mode = key === 'pass' ? (m ? 'passmask' : (op === 255 ? 'flatten' : 'passop')) : 'isol';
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
    if (pmax === 255) g.set(mp.subarray(0, g.length));
    else for (let i = 0; i < g.length; i++) g[i] = Math.round(mp[i] * 255 / pmax);
    const res = featherDensityPlane({ gray: g, width: mask.width, height: mask.height, top: mask.top, left: mask.left,
      defaultColor: mask.defaultColor, relative: !!mask.relative,
      layerTop: layer?.bounds?.top || 0, layerLeft: layer?.bounds?.left || 0 },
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
    if (mx >= 0 && my >= 0 && mx < g.mask.width && my < g.mask.height && g.mp) v = g.mp[my * g.mask.width + mx] / pmax;
    if (g.mask.invert) v = 1 - v;
    const gd = g.mask.density == null ? 255 : g.mask.density;
    if (gd < 255) v = 1 - (1 - v) * gd / 255;
    return v;
  };
  const groupMaskAt = (index, dx, dy) => {
    let mv = 1;
    for (const g of groupSpans) {
      if (!g.mask || g.mode === 'passmask' || index <= g.end || index >= g.head) continue;
      mv *= spanMaskAt(g, dx, dy);
    }
    return mv;
  };
  for (let layerIndex = 0; layerIndex < doc.layers.length; layerIndex++) {
    const l = doc.layers[layerIndex];
    const span = spanByEnd.get(layerIndex);
    if (span && span.hidden) continue;
    if (span && (span.mode === 'passop' || span.mode === 'passmask')) {

      span.before = { planes: [planes[0].slice(), planes[1].slice(), planes[2].slice()], alpha: alpha.slice() };
      continue;
    }
    if (span && span.mode === 'isol') {


      const sub = compositeLab(Object.assign({}, doc, { layers: doc.layers.slice(span.end + 1, span.head) }), width, height);
      if (!sub.supported) return { supported: false, reasons: ['隔离组内层无法原生合成：' + (sub.reasons ? sub.reasons[0] : '')] };
      const op = span.opacity / 255;
      if (!(op > 0)) continue;
      for (let i = 0; i < n; i++) {
        const sa = sub.alpha[i] * op * spanMaskAt(span, i % width, (i / width) | 0);
        if (!(sa > 0)) continue;
        const ba = alpha[i], ao = sa + ba * (1 - sa);
        for (let c = 0; c < 3; c++) {
          const cb = planes[c][i], cs = sub.planes[c][i];
          const b = (span.key === 'norm' || span.key === 'pass') ? cs
            : ((c !== 0 && LAB_L_ONLY.has(span.key)) ? cb : blendSeparableChannel(span.key, cb, cs));
          planes[c][i] = ((1 - sa) * ba * cb + sa * ((1 - ba) * cs + ba * b)) / ao;
        }
        alpha[i] = ao;
      }
      continue;
    }
    const headSpan = spanByHead.get(layerIndex);
    if (headSpan && (headSpan.mode === 'passop' || headSpan.mode === 'passmask') && headSpan.before) {

      const b = headSpan.before, op = headSpan.opacity / 255;
      const useMask = headSpan.mode === 'passmask';
      for (let i = 0; i < n; i++) {
        const a = useMask ? op * spanMaskAt(headSpan, i % width, (i / width) | 0) : op;
        const ba = b.alpha[i], ca = alpha[i];
        const oa = ba * (1 - a) + ca * a;
        if (!(oa > 0)) { planes[0][i] = planes[1][i] = planes[2][i] = 0; alpha[i] = 0; continue; }
        for (let c = 0; c < 3; c++) planes[c][i] = (b.planes[c][i] * ba * (1 - a) + planes[c][i] * ca * a) / oa;
        alpha[i] = oa;
      }
    }
    if (skipGroup.has(layerIndex)) continue;
    if (l.group) continue;
    if (l.adjustment && (LAB_ADJ_IGNORED.has(l.adjustment.key) || LAB_ADJ_IGNORED_EXTRA.has(l.adjustment.key))) continue;
    if (l.adjustment && l.adjustment.key === 'blnc' && labBlnc(adjustmentRenderParams(l.adjustment))?.noop) continue;
    if (l.adjustment && (l.adjustment.key === 'nvrt' || l.adjustment.key === 'curv' || l.adjustment.key === 'hue2'
      || l.adjustment.key === 'post' || l.adjustment.key === 'brit' || l.adjustment.key === 'CgEd'
      || l.adjustment.key === 'thrs' || l.adjustment.key === 'grdm' || l.adjustment.key === 'blnc')) {





      const ap = (l.adjustment.key === 'curv' || l.adjustment.key === 'hue2' || l.adjustment.key === 'post'
        || l.adjustment.key === 'brit' || l.adjustment.key === 'CgEd' || l.adjustment.key === 'thrs'
        || l.adjustment.key === 'grdm' || l.adjustment.key === 'blnc') ? adjustmentRenderParams(l.adjustment) : null;
      if (l.adjustment.key === 'curv' && ap?.type !== 'curves') return { supported: false, reasons: ['曲线参数无法解析'] };
      if (l.adjustment.key === 'post' && ap?.type !== 'posterize') return { supported: false, reasons: ['色调分离参数无法解析'] };
      if ((l.adjustment.key === 'brit' || l.adjustment.key === 'CgEd') && ap?.type !== 'brightnessContrast')
        return { supported: false, reasons: ['亮度/对比度参数无法解析'] };
      if (l.adjustment.key === 'thrs' && ap?.type !== 'threshold') return { supported: false, reasons: ['阈值参数无法解析'] };
      if (l.adjustment.key === 'grdm' && (ap?.type !== 'gradientMap' || ap.method === 'Smoo'))
        return { supported: false, reasons: ['渐变映射参数无法解析或为平滑方法'] };
      const hs = l.adjustment.key === 'hue2' ? labHueSat(ap) : null;
      if (l.adjustment.key === 'hue2' && !hs) return { supported: false, reasons: ['Lab 着色/分段色域尚未接入'] };
      if (l.adjustment.key === 'blnc' && doc.depth !== 8) return { supported: false, reasons: ['Lab 色彩平衡仅接 8 位'] };
      const adjMask = l.mask && !l.mask.disabled ? l.mask : null, adjOp = (l.opacity ?? 255) / 255, adjBlend = l.blendMode || 'norm';
      const adjClip = l.clipping ? baseCov : null;
      if (l.clipping && !adjClip) return { supported: false, reasons: ['剪贴调整层缺少可裁剪的基底像素层'] };
      const gmApply = groupSpans.some(g => layerIndex > g.end && layerIndex < g.head);
      const before = (adjMask || adjOp !== 1 || adjBlend !== 'norm' || adjClip || gmApply) ? [planes[0].slice(), planes[1].slice(), planes[2].slice()] : null;
      if (l.adjustment.key === 'nvrt') {
        for (let i = 0; i < n; i++) { planes[0][i] = 1 - planes[0][i]; planes[1][i] = -planes[1][i]; planes[2][i] = -planes[2][i]; }
      } else if (l.adjustment.key === 'hue2') {



        const d = hs.hue ? hue2Delta(hs.hue) : 0;
        for (let i = 0; i < n; i++) {
          if (d) {
            const A = Math.round(planes[1][i] * 127), B = Math.round(planes[2][i] * 127);
            const m = Math.max(Math.abs(A), Math.abs(B));
            if (m > 0) {
              let p = squarePerim(A, B) + d;
              if (p >= 7) p -= 8; else if (p < -1) p += 8;
              const [ux, uy] = squarePoint(p);
              if (doc.depth === 8) {
                planes[1][i] = truncByte(ux * m) / 127;
                planes[2][i] = truncByte(uy * m) / 127;
              } else {
                planes[1][i] = ux * m / 127;
                planes[2][i] = uy * m / 127;
              }
            }
          }
          planes[1][i] *= hs.sat; planes[2][i] *= hs.sat;
          planes[0][i] = hs.lit >= 0 ? planes[0][i] + hs.lit * (1 - planes[0][i]) : planes[0][i] * (1 + hs.lit);
        }
      } else if (l.adjustment.key === 'blnc') {


        const bv = labBlnc(ap).v;
        const T = colorBalanceCurve('midtones', bv);
        for (let i = 0; i < n; i++) {
          const g = blncGate(Math.round(planes[0][i] * 255));
          if (g <= 0) continue;
          const B = Math.max(0, Math.min(255, Math.round(planes[2][i] * 127 + 128)));
          const db = truncByte(g * (T[B] - B));
          if (db) planes[2][i] = (B + db - 128) / 127;
        }
      } else if (l.adjustment.key === 'grdm') {
        const lut = labGradientLut(ap);
        for (let i = 0; i < n; i++) {
          let t = planes[0][i]; if (ap.reverse) t = 1 - t;
          const k = Math.max(0, Math.min(4095, Math.round(t * 4095))) * 4;
          planes[0][i] = lut[k] / 255;
          planes[1][i] = (lut[k + 1] - 128) / 127;
          planes[2][i] = (lut[k + 2] - 128) / 127;
        }
      } else if (l.adjustment.key === 'thrs') {


        const level = ap.level;
        for (let i = 0; i < n; i++) {
          const white = planes[0][i] * 255 >= level;
          planes[0][i] = white ? 1 : 0; planes[1][i] = 0; planes[2][i] = 0;
        }
      } else if (l.adjustment.key === 'post' || l.adjustment.key === 'brit' || l.adjustment.key === 'CgEd') {


        const lut = buildAdjustmentLut(ap).r;
        if (doc.depth === 16 && l.adjustment.key === 'post') {

          const lv = ap.levels, pm = 65535, norm = 127 * 257, bias = 128 * 257;



          const bin = v => Math.min(lv - 1, Math.floor((v + 0.5) * lv / (pm + 1)));
          for (let i = 0; i < n; i++) {
            planes[0][i] = bin(Math.floor(planes[0][i] * pm + 0.5)) * (pm / (lv - 1)) / pm;
            planes[1][i] = (bin(Math.floor(planes[1][i] * norm + bias + 0.5)) * (pm / (lv - 1)) - bias) / norm;
            planes[2][i] = (bin(Math.floor(planes[2][i] * norm + bias + 0.5)) * (pm / (lv - 1)) - bias) / norm;
          }
        } else if (doc.depth === 16) {

          const at = v => { const x = Math.max(0, Math.min(255, v)); const i = Math.min(254, Math.floor(x)), f = x - i; return lut[i] + (lut[i + 1] - lut[i]) * f; };
          for (let i = 0; i < n; i++) {
            planes[0][i] = at(planes[0][i] * 255) / 255;
            planes[1][i] = (at(planes[1][i] * 127 + 128) - 128) / 127;
            planes[2][i] = (at(planes[2][i] * 127 + 128) - 128) / 127;
          }
        } else {
          for (let i = 0; i < n; i++) {
            planes[0][i] = lut[Math.max(0, Math.min(255, Math.round(planes[0][i] * 255)))] / 255;
            planes[1][i] = (lut[Math.max(0, Math.min(255, Math.round(planes[1][i] * 127 + 128)))] - 128) / 127;
            planes[2][i] = (lut[Math.max(0, Math.min(255, Math.round(planes[2][i] * 127 + 128)))] - 128) / 127;
          }
        }
      } else {

        const chs = ap.channels || {};
        const own = k => (Array.isArray(chs[k]) && chs[k].length >= 2)
          ? buildAdjustmentLut({ type: 'curves', channels: { [k]: chs[k] } }) : null;
        const lr = own('r'), lg = own('g'), lb = own('b');
        if (lr || lg || lb) {
          const idx = v => Math.max(0, Math.min(255, Math.round(v)));
          for (let i = 0; i < n; i++) {
            if (lr) planes[0][i] = lr.r[idx(planes[0][i] * 255)] / 255;
            if (lg) planes[1][i] = (lg.g[idx(planes[1][i] * 127 + 128)] - 128) / 127;
            if (lb) planes[2][i] = (lb.b[idx(planes[2][i] * 127 + 128)] - 128) / 127;
          }
        }
      }
      if (before) {
        const mp = l.nativePlanes?.[-2] || l.nativePlanes?.[-3] || null;
        const md = adjMask && adjMask.defaultColor != null ? adjMask.defaultColor / 255 : 1;
        const afp = adjMask ? featherPlane(adjMask, mp, l) : null;
        for (let i = 0; i < n; i++) {
          let mv = 1;
          if (adjMask) {
            const dx = i % width, dy = (i / width) | 0;
            if (afp) mv = afp.gray[dy * width + dx] / 255;
            else {
              const mx = dx - adjMask.left, my = dy - adjMask.top;
              mv = (mx >= 0 && my >= 0 && mx < adjMask.width && my < adjMask.height && mp) ? mp[my * adjMask.width + mx] / pmax : md;
            }
            if (adjMask.invert) mv = 1 - mv;
            const ad = adjMask.density == null ? 255 : adjMask.density;
            if (ad < 255) mv = 1 - (1 - mv) * ad / 255;
          }
          const eff = adjOp * mv * (adjClip ? adjClip(i % width, (i / width) | 0) : 1)
            * groupMaskAt(layerIndex, i % width, (i / width) | 0);
          if (eff >= 1 && adjBlend === 'norm') continue;
          for (let c = 0; c < 3; c++) {


            const blended = adjBlend === 'mul '
              ? (c === 0 ? before[c][i] * planes[c][i] : before[c][i] * Math.abs(planes[c][i]))
              : planes[c][i];
            planes[c][i] = before[c][i] + (blended - before[c][i]) * eff;
          }
        }
      }
      continue;
    }
    let ll = l;
    if (l.fill) {
      const mk = v => { const a = doc.depth === 16 ? new Uint16Array(n) : new Uint8Array(n); a.fill(v); return a; };
      const nrm = NORM16[1], bias = BIAS16[1];
      let np;
      if (l.fill.params && l.fill.params.desc && l.fill.params.desc.Grad) {
        const gf = labGradientFill(l, width, height);
        if (!gf) return { supported: false, reasons: ['Lab 渐变填充无法解析（仅经典方法/不透明色标）'] };
        np = { 0: new (doc.depth === 16 ? Uint16Array : Uint8Array)(n), 1: new (doc.depth === 16 ? Uint16Array : Uint8Array)(n), 2: new (doc.depth === 16 ? Uint16Array : Uint8Array)(n), [-1]: mk(pmax) };
        for (let yy = 0; yy < height; yy++) for (let xx = 0; xx < width; xx++) {
          const t = gf.T(xx, yy), qi = Math.max(0, Math.min(4095, Math.round(t * 4095))) * 3, ii = yy * width + xx;
          np[0][ii] = Math.round(gf.lut[qi] * pmax);
          np[1][ii] = Math.round(gf.lut[qi + 1] * nrm + bias);
          np[2][ii] = Math.round(gf.lut[qi + 2] * nrm + bias);
        }
      } else {
        const [L100, A, B] = labFillColor(l);
        np = { 0: mk(Math.round(L100 / 100 * pmax)), 1: mk(Math.round(A / 127 * nrm + bias)), 2: mk(Math.round(B / 127 * nrm + bias)), [-1]: mk(pmax) };
      }
      if (l.nativePlanes?.[-2]) np[-2] = l.nativePlanes[-2];
      if (l.nativePlanes?.[-3]) np[-3] = l.nativePlanes[-3];
      ll = { ...l, width, height, bounds: { top: 0, left: 0, bottom: height, right: width }, nativePlanes: np };
    }
    if (ll.hidden || ll.opacity === 0 || !(ll.width > 0 && ll.height > 0)) continue;
    const p = ll.nativePlanes, opacity = ((ll.opacity ?? 255) / 255) * ((ll.fillOpacity ?? 255) / 255), mask = ll.mask;
    const lfp = mask && !mask.disabled ? featherPlane(mask, p[-2] || p[-3], ll) : null;
    for (let y = 0; y < ll.height; y++) for (let x = 0; x < ll.width; x++) {
      const dx = x + ll.bounds.left, dy = y + ll.bounds.top; if (dx < 0 || dy < 0 || dx >= width || dy >= height) continue;
      const si = y * ll.width + x, di = dy * width + dx;
      let sa = (p[-1] ? p[-1][si] / pmax : 1) * opacity;
      if (mask && !mask.disabled) {
        let mv;
        if (lfp) mv = lfp.gray[dy * width + dx] / 255;
        else {
          const mx = mask.relative ? x - mask.left : dx - mask.left, my = mask.relative ? y - mask.top : dy - mask.top;
          const mp = p[-2] || p[-3]; mv = mask.defaultColor == null ? 1 : mask.defaultColor / 255;
          if (mx >= 0 && my >= 0 && mx < mask.width && my < mask.height) { if (!mp) return { supported: false, reasons: ['缺原生蒙版通道'] }; mv = mp[my * mask.width + mx] / pmax; }
        }
        if (mask.invert) mv = 1 - mv;
        const ld = mask.density == null ? 255 : mask.density;
        if (ld < 255) mv = 1 - (1 - mv) * ld / 255;
        sa *= mv;
      }
      sa *= groupMaskAt(layerIndex, dx, dy);
      if (ll.clipping) { if (!baseCov) return { supported: false, reasons: ['剪贴像素层缺少可裁剪的基底像素层'] }; sa *= baseCov(dx, dy); }
      if (!(sa > 0)) continue;
      const ba = alpha[di], ao = sa + ba * (1 - sa);
      for (let c = 0; c < 3; c++) {
        const cb = planes[c][di], cs = (p[c][si] - BIAS16[c]) / NORM16[c];


        const lmode = ll.blendMode || 'norm';
        const b = (lmode === 'norm' || lmode === 'pass') ? cs
          : ((c !== 0 && LAB_L_ONLY.has(lmode)) ? cb : blendSeparableChannel(lmode, cb, cs));
        planes[c][di] = ((1 - sa) * ba * cb + sa * ((1 - ba) * cs + ba * b)) / ao;
      }
      alpha[di] = ao;
    }
    if (!ll.clipping) {
      const bL = ll.bounds.left, bT = ll.bounds.top, bW = ll.width, bH = ll.height, bA = p[-1] || null;
      baseCov = (dx, dy) => { const x = dx - bL, y = dy - bT; if (x < 0 || y < 0 || x >= bW || y >= bH) return 0; return bA ? bA[y * bW + x] / pmax : 1; };
    }
  }
  return { supported: true, planes, alpha, width, height };
}


export function labCompositeRGBA(native) {
  if (!native.supported) throw new Error('缺可用 Lab 合成');
  const { width, height, planes, alpha } = native, data = new Uint8ClampedArray(width * height * 4);
  const tmp = [0, 0, 0];
  for (let i = 0; i < width * height; i++) {
    labFloatToRgb8(planes[0][i] * 100, planes[1][i] * 127, planes[2][i] * 127, tmp);
    data[i * 4] = tmp[0]; data[i * 4 + 1] = tmp[1]; data[i * 4 + 2] = tmp[2];
    data[i * 4 + 3] = Math.round(Math.max(0, Math.min(1, alpha[i])) * 255);
  }
  return { data, width, height };
}

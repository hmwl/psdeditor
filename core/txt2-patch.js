














import { parseEngineData, serializeEngineData } from './engine-data.js';
import { templateB64, TEMPLATE_TEXT } from './txt2-template.js';

const b64ToU8 = b64 => {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
};


function patchTextObject(obj, newText, style = {}) {
  const text = obj?.['0']?.['0'];
  if (typeof text !== 'string') return false;
  obj['0']['0'] = newText;

  const n = [...newText].length;
  for (const rk of ['5', '6']) {
    const runs = obj?.['0']?.[rk]?.['0'];
    if (Array.isArray(runs)) {
      runs.length = 1;
      if (runs[0]) runs[0]['1'] = n;
    }
  }


  const f6 = obj?.['0']?.['6']?.['0']?.[0]?.['0']?.['0']?.['6'];
  if (f6) {
    if (style.fontIndex != null && Number.isInteger(+style.fontIndex)) f6['0'] = +style.fontIndex;
    if (style.fontSize != null && isFinite(+style.fontSize)) f6['1'] = +style.fontSize;
    if (style.leading != null && isFinite(+style.leading)) f6['5'] = Math.round(+style.leading);
    else if (style.fontSize != null) f6['5'] = Math.round(+style.fontSize * 1.75);
  }
  return true;
}













export function buildTxt2ForText(texts, styles, textIndexes = null, frames = null) {
  try {
    const list = Array.isArray(texts) ? texts : [texts];
    if (!list.length || !list.some(t => String(t || '').trim())) return null;
    const norm = list.map(t => {
      t = String(t || '');
      return t.includes('\r') ? t : t + '\r';
    });
    const styleList = Array.isArray(styles) ? styles : list.map(() => styles || {});


    const idx = norm.map((_, i) => {
      const n = Array.isArray(textIndexes) ? Number(textIndexes[i]) : NaN;
      return Number.isInteger(n) && n >= 0 ? n : i;
    });
    const used = new Set();
    for (let i = 0; i < idx.length; i++) { while (used.has(idx[i])) idx[i]++; used.add(idx[i]); }
    const orig = b64ToU8(templateB64);
    const ed = parseEngineData(orig);
    if (!ed) return null;
    const model = ed['1']?.['1'];
    if (!model || !model['0']) return null;
    const tplObj = model['0'];


    const fs0 = ed['0']?.['1']?.['0'];
    const fontIndex = new Map();
    if (Array.isArray(fs0) && fs0.length) {
      const nameOf = e => String(e?.['0']?.['0']?.['0'] || '');
      fs0.forEach((e, i) => { const n = nameOf(e); if (n) fontIndex.set(n, i); });
      const base = fs0[0];
      for (const s of styleList) {
        const name = s && s.font ? String(s.font) : '';
        if (!name || fontIndex.has(name)) continue;
        const e = JSON.parse(JSON.stringify(base));
        e['0']['0']['0'] = name;
        fs0.push(e);
        fontIndex.set(name, fs0.length - 1);
      }
    }
    const indexedStyles = styleList.map(s => {
      const o = { ...(s || {}) };
      const name = o.font ? String(o.font) : '';
      if (name && fontIndex.has(name)) o.fontIndex = fontIndex.get(name);
      else if (fontIndex.size) o.fontIndex = 0;
      return o;
    });

    const objs = norm.map((t, i) => {
      const clone = JSON.parse(JSON.stringify(tplObj));
      return patchTextObject(clone, t, indexedStyles[i]) ? clone : null;
    });
    if (objs.some(o => !o)) return null;


    const frameArr = ed['0'] && ed['0']['8'] && ed['0']['8']['0'];
    const tplFrame = Array.isArray(frameArr) && frameArr[0];
    if (!tplFrame) return null;
    const cloneFrame = () => JSON.parse(JSON.stringify(tplFrame));
    const floatNums = a => { const o = a.map(Number); o.__engineParsed = true; o.__engineFloats = o.map((_, k) => String(k)); return o; };
    const makeFrame = spec => {
      const cps = spec && Array.isArray(spec.controlPoints) ? spec.controlPoints : null;
      if (!cps || cps.length < 8) return cloneFrame();
      if (+spec.type === 2) {
        const p2 = {
          '0': 2,
          '2': floatNums(Array.isArray(spec.matrix) && spec.matrix.length >= 6 ? spec.matrix : [1, 0, 0, 1, 0, 0]),
          '6': floatNums(Array.isArray(spec.range) && spec.range.length >= 2 ? spec.range : [0, cps.length / 8]),
        };
        if (spec.flip) p2['11'] = { '0': true };
        return { '0': { '1': { '0': floatNums(cps) }, '2': p2 } };
      }
      if (+spec.type === 1) {
        return { '0': { '1': { '0': floatNums(cps) },
          '2': { '0': 1, '6': [-2, -2], '11': { '4': -2, '18': -2, '22': 0.025 } } } };
      }
      return cloneFrame();
    };
    const specOf = new Map(idx.map((k, i) => [k, frames && Array.isArray(frames) ? frames[i] : null]));


    for (const k of Object.keys(model)) if (/^\d+$/.test(k)) delete model[k];
    model.length = 0;
    const maxIdx = Math.max(0, ...idx);
    const frameList = [];
    for (let k = 0; k <= maxIdx; k++) {
      const at = idx.indexOf(k);
      const spec = at >= 0 ? specOf.get(k) : null;
      let obj;
      if (at >= 0) obj = objs[at];
      else { obj = JSON.parse(JSON.stringify(tplObj)); if (!patchTextObject(obj, '\r', { fontIndex: 0 })) return null; }

      if (obj['1'] && Array.isArray(obj['1']['0']) && obj['1']['0'][0]) obj['1']['0'][0]['0'] = k;
      if (obj['0'] && obj['0']['10']) obj['0']['10']['0'] = spec && +spec.type === 2 ? 4 : 1;
      frameList.push(makeFrame(spec));
      model[k] = obj;
    }
    frameArr.length = 0;
    delete frameArr.__engineParsed;
    delete frameArr.__engineFloats;
    for (const f of frameList) frameArr.push(f);
    return serializeEngineData(ed, { format: 'compact' });
  } catch { return null; }
}















const BLEND = {
  'norm': 'normal', 'mul ': 'multiply', 'scrn': 'screen', 'over': 'overlay',
  'sLit': 'softLight', 'hLit': 'hardLight', 'diff': 'difference', 'smud': 'exclusion',
  'lite': 'lighten', 'dark': 'darken', 'idiv': 'colorBurn', 'div ': 'colorDodge',
  'lddg': 'linearDodge', 'lbrn': 'linearBurn', 'fsub': 'subtract', 'fdiv': 'divide',
  'hue ': 'hue', 'sat ': 'saturation', 'colr': 'color', 'lum ': 'luminosity',
};
const blend = key => BLEND[key] || 'normal';
const px = v => ({ __unit: '#Pxl', value: Math.max(0, v / 65536) });
const angle = v => ({ __unit: '#Ang', value: v / 65536 });
const pct = v => ({ __unit: '#Prc', value: Math.max(0, Math.min(100, Math.round(v / 255 * 100))) });
const crPt = (h, v) => ({ __name: '', __classID: 'CrPt', Hrzn: h, Vrtc: v, __doub: { Hrzn: true, Vrtc: true } });
const linearContour = () => ({ __name: '', __classID: 'ShpC', 'Nm  ': '线性', 'Crv ': [crPt(0, 0), crPt(255, 255)] });
function color(c) {
  const a = (c && c.components) || [0, 0, 0, 0];
  return { __name: '', __classID: 'RGBC', 'Rd  ': Math.round(a[0] / 257), 'Grn ': Math.round(a[1] / 257), 'Bl  ': Math.round(a[2] / 257),
    __doub: { 'Rd  ': true, 'Grn ': true, 'Bl  ': true } };
}
const common = (cls, m, blendKey) => ({
  __name: '', __classID: cls, enab: m.enabled !== false, present: true, showInDialog: true,
  'Md  ': { __enumType: 'BlnM', value: blend(blendKey) }, 'Clr ': color(m.nativeColor || m.color),
  Opct: pct(m.opacity == null ? 255 : m.opacity), AntA: true, TrnS: linearContour(),
});


export function legacyEffectsToModern(legacy) {
  if (!legacy || !Array.isArray(legacy.effects)) return null;
  const by = new Map(legacy.effects.map(e => [e.type, e.data || {}]));
  const out = { __name: '', __classID: 'null', Scl: { __unit: '#Prc', value: 100 }, masterFXSwitch: true };
  let any = false;
  const ds = by.get('dsdw'), is = by.get('isdw'), og = by.get('oglw'), ig = by.get('iglw'), so = by.get('sofi'), bv = by.get('bevl');
  if (ds && ds.enabled) {
    out.DrSh = { ...common('DrSh', ds, ds.blendKey), uglg: !!ds.useGlobalAngle, lagl: angle(ds.angle),
      Dstn: px(ds.distance), Ckmt: px(ds.intensity || 0), blur: px(ds.blur), Nose: { __unit: '#Prc', value: 0 }, layerConceals: true };
    any = true;
  }
  if (is && is.enabled) {
    out.IrSh = { ...common('IrSh', is, is.blendKey), uglg: !!is.useGlobalAngle, lagl: angle(is.angle),
      Dstn: px(is.distance), Ckmt: px(is.intensity || 0), blur: px(is.blur), Nose: { __unit: '#Prc', value: 0 } };
    any = true;
  }
  if (og && og.enabled) {
    out.OrGl = { ...common('OrGl', og, og.blendKey), GlwT: { __enumType: 'BETE', value: 'SfBL' },
      Ckmt: px(og.intensity || 0), blur: px(og.blur), Nose: { __unit: '#Prc', value: 0 }, ShdN: { __unit: '#Prc', value: 0 }, Inpr: { __unit: '#Prc', value: 50 }, AntA: false };
    any = true;
  }
  if (ig && ig.enabled) {
    out.IrGl = { ...common('IrGl', ig, ig.blendKey), GlwT: { __enumType: 'BETE', value: 'SfBL' },
      Ckmt: px(ig.intensity || 0), blur: px(ig.blur), Nose: { __unit: '#Prc', value: 0 }, ShdN: { __unit: '#Prc', value: 0 }, Inpr: { __unit: '#Prc', value: 100 },
      AntA: false, glwS: { __enumType: 'IGSr', value: 'SrcE' } };
    any = true;
  }
  if (so && so.enabled) {
    out.SoFi = { ...common('SoFi', so, so.blendKey), AntA: undefined, TrnS: undefined };
    any = true;
  }
  if (bv && bv.enabled) {


    const style = +bv.style | 0;
    const kind = style === 1 ? 'OtrB' : style === 3 ? 'Embs' : style === 4 ? 'PlEb' : style === 5 ? 'strokeEmboss' : 'InrB';
    const size = Math.max(0, (+bv.blur || 0) / 65536) * (kind === 'Embs' || kind === 'PlEb' ? 2 : 1);
    out.ebbl = {
      __name: '', __classID: 'ebbl', enab: true, present: true, showInDialog: true,
      hglM: { __enumType: 'BlnM', value: blend(bv.highlightBlendKey) }, hglC: color(bv.highlightColor),
      hglO: pct(bv.highlightOpacity == null ? 255 : bv.highlightOpacity),
      sdwM: { __enumType: 'BlnM', value: blend(bv.shadowBlendKey) }, sdwC: color(bv.shadowColor),
      sdwO: pct(bv.shadowOpacity == null ? 255 : bv.shadowOpacity),
      bvlT: { __enumType: 'bvlT', value: 'SfBL' }, bvlS: { __enumType: 'BESl', value: kind },
      uglg: !!bv.useGlobalAngle, lagl: angle(bv.angle), Lald: { __unit: '#Ang', value: 30 },
      srgR: { __unit: '#Prc', value: 100 }, blur: px(size * 65536),
      bvlD: { __enumType: 'BESs', value: bv.direction ? 'Out ' : 'In  ' },
      TrnS: linearContour(), antialiasGloss: false, Sftn: px(0), useShape: false, useTexture: false,
    };
    any = true;
  }

  return any ? out : null;
}

export default { legacyEffectsToModern };

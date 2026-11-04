


import { blendSeparableChannel, adjustmentRenderParams, gradientT } from './compose.js';
import { featherDensityPlane } from './mask-feather.js';
import { buildAdjustmentLut, applyAdjustment, grayRampLut } from './adjust.js';
import { buildGradientLut, classicValue, gradientMidpoint } from './paint-fill.js';
import { buildTransform, labFloatToRgb8 } from './color-convert.js';
import { sRGBProfile, genericCmykProfile } from './icc.js';






export const CMYK_ADJ_IGNORED=new Set(['blwh', 'vibA', 'expA']);
const CMYK_ADJ_OK=new Set(['mixr', 'nvrt', 'post', 'curv', 'levl', 'brit', 'CgEd', 'hue2', 'thrs', 'selc', 'blnc', 'grdm']);







const CMYK_ADJ_BLEND_OK=new Set(['norm', 'mul ', 'scrn', 'lite', 'dark']);








function buildCMYKGradientLut(ap, codec) {
  const prof = codec && codec.profile && codec.profile.colorSpace === 'CMYK' ? codec.profile : genericCmykProfile();
  const xf = buildTransform(sRGBProfile(), prof), o = [0, 0, 0, 0];
  const stops = ap.stops, n = stops.length;
  const vals = stops.map(s => { xf.eval(s.color.map(v => v / 255), o); const r = [0, 0, 0, 0]; for (let c = 0; c < 4; c++) r[c] = 1 - Math.max(0, Math.min(1, o[c])); return r; });
  const poss = stops.map(s => s.position);
  const lut = [new Float32Array(256), new Float32Array(256), new Float32Array(256), new Float32Array(256)];
  for (let i = 0; i < 256; i++) {
    let t = i / 255;
    if (ap.reverse) t = 1 - t;
    let out;
    if (t <= poss[0]) out = vals[0];
    else if (t >= poss[n - 1]) out = vals[n - 1];
    else {
      let seg = 0;
      while (seg < n - 2 && t > poss[seg + 1]) seg++;
      const span = poss[seg + 1] - poss[seg];
      let u = span > 0 ? Math.min(1, Math.max(0, (t - poss[seg]) / span)) : 0;
      const mid = stops[seg].midpoint == null ? 0.5 : stops[seg].midpoint;
      if (mid !== 0.5) u = Math.pow(u, Math.log(0.5) / Math.log(mid));
      out = n === 2 ? vals[0].map((v, c) => v + (vals[1][c] - v) * (u + u * u * (3 - 2 * u)) / 2) : classicValue(vals, poss, seg, u, 1);
    }
    for (let c = 0; c < 4; c++) lut[c][i] = out[c];
  }
  return lut;
}
function applyGradientMapCMYK(planes, max, lut, width, height) {
  const n = width * height;
  for (let i = 0; i < n; i++) {
    const t = (0.299 * planes[0][i] + 0.587 * planes[1][i] + 0.114 * planes[2][i]) / max * (planes[3][i] / max);
    const k = Math.max(0, Math.min(255, Math.round(t * 255)));
    for (let c = 0; c < 4; c++) planes[c][i] = Math.round(lut[c][k] * max);
  }
}










function applyMixerCMYK(planes,max,rows,width,height,mono){
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=y*width+x;
    const k=[0,1,2,3].map(c=>max-planes[c][i]);
    if(mono){
      const r=rows[0]||{red:0,green:0,blue:0,constant:0};
      const t=Math.max(0,Math.min(max,(k[0]*(r.red||0)+k[1]*(r.green||0)+k[2]*(r.blue||0))/100+(r.constant||0)*max/100));
      planes[0][i]=max;planes[1][i]=max;planes[2][i]=max;planes[3][i]=max-t;
      continue;
    }
    const out=[0,1,2,3].map((_,j)=>{
      const r=rows[j]||{red:0,green:0,blue:0,constant:0};
      let v=(k[0]*(r.red||0)+k[1]*(r.green||0)+k[2]*(r.blue||0))/100;
      if(j<3) v+=(r.constant||0)*max/100;
      return v;
    });
    const rk=rows[3]||{red:0,green:0,blue:0,constant:0};
    out[3]=(k[0]*(rk.red||0)+k[1]*(rk.green||0)+k[2]*(rk.blue||0))/100+(rk.constant||0)*max/100;
    for(let c=0;c<4;c++)planes[c][i]=Math.max(0,Math.min(max,max-out[c]));
  }
}
const MODES=new Set(['norm','mul ','scrn','dark','lite','diff','smud','over','hLit','sLit']);

function cmykFillColor(l,max,codec){
  const d=l&&l.fill&&l.fill.params&&l.fill.params.desc&&l.fill.params.desc['Clr '];
  if(!d)return null;
  if(d.__classID==='CMYC'){
    const v=['Cyn ','Mgnt','Ylw ','Blck'].map(k=>+d[k]);
    return v.every(Number.isFinite)?v.map(x=>Math.round(max*(1-Math.max(0,Math.min(100,x))/100))):null;
  }
  let rgb=null;
  if(d.__classID==='RGBC')rgb=[+d['Rd  '],+d['Grn '],+d['Bl  ']];
  else if(d.__classID==='LbCl'||d.__classID==='LABC'){const o=[0,0,0];labFloatToRgb8(+d['Lmnc'],+d['A   '],+d['B   '],o);rgb=o;}
  if(!rgb||!rgb.every(Number.isFinite)||!codec)return null;
  const t=[0,0,0,0];codec.fromRgb8(Math.round(rgb[0]),Math.round(rgb[1]),Math.round(rgb[2]),t);
  return t.map(v=>Math.round(v*max/255));
}














const PS_LMS = [
  [0.8189330101, 0.3618667424, -0.1288597137],
  [0.0329845436, 0.9293118715, 0.0361456387],
  [0.0482003018, 0.2643662691, 0.633851707],
];
const PS_LAB = [
  [0.2104542553, 0.793617785, -0.0040720468],
  [1.9779984951, -2.428592205, 0.4505937099],
  [0.0259040371, 0.7827717662, -0.808675766],
];
const PS_LAB_INV = [
  [1, 0.39633779217, 0.21580375806],
  [1, -0.10556134232, -0.063854174772],
  [1, -0.089484182095, -1.2914855379],
];
const PS_LMS_INV = [
  [1.2270138511, -0.5577999806, 0.28125614897],
  [-0.0405801784, 1.1122568696, -0.071676678666],
  [-0.0763812845, -0.4214819784, 1.5861632204],
];
const BRAD_50_65 = [
  [0.9555766, -0.0230393, 0.0631636],
  [-0.0282895, 1.0099416, 0.0210077],
  [0.0122982, -0.020483, 1.3299098],
];
const BRAD_65_50 = [
  [1.0478112477, 0.022886571909, -0.0501269520396],
  [0.0295418529757, 0.990484995309, -0.0170491122184],
  [-0.00923452591439, 0.015043607108, 0.752131651572],
];
const D50_WP = [0.9642, 1.0, 0.8249];
const mul3 = (m, v) => [m[0][0]*v[0]+m[0][1]*v[1]+m[0][2]*v[2], m[1][0]*v[0]+m[1][1]*v[1]+m[1][2]*v[2], m[2][0]*v[0]+m[2][1]*v[1]+m[2][2]*v[2]];

function xyzD50ToPsLab(xyz) {
  const lms = mul3(PS_LMS, mul3(BRAD_50_65, xyz));
  return mul3(PS_LAB, lms.map(Math.cbrt));
}

function psLabToXyzD50(lab) {
  const lms = mul3(PS_LAB_INV, lab).map(v => v * v * v);
  return mul3(BRAD_65_50, mul3(PS_LMS_INV, lms));
}


function packXyz16(xyz) {
  return xyz.map((v, i) => {
    const n = v / D50_WP[i];
    return Math.trunc(Math.max(0, n) * 32768) & 0xffff;
  });
}
function unpackXyz16(ints) {
  return ints.map((v, i) => (v / 32768) * D50_WP[i]);
}


const SMOO_S = 0.2, SMOO_SCALE = 4096;
function smoMid(poss, i, mids) {
  const span = poss[i + 1] - poss[i];
  const pct = Math.min(95, Math.max(5, Math.round((mids[i] == null ? 0.5 : mids[i]) * 100)));
  return poss[i] + Math.floor((pct * span + 50) / 100);
}
function smoAugmented(poss, vals, mids) {
  const n = poss.length;
  const avg = i => vals[i].map((v, c) => (v + vals[i + 1][c]) / 2);
  const m0 = smoMid(poss, 0, mids);
  const pts = [{ pos: poss[0] - Math.floor((m0 - poss[0]) / 2), v: vals[0].slice() }];
  for (let i = 0; i < n - 1; i++) {
    pts.push({ pos: poss[i], v: vals[i].slice() });
    pts.push({ pos: smoMid(poss, i, mids), v: avg(i) });
  }
  pts.push({ pos: poss[n - 1], v: vals[n - 1].slice() });
  const mL = smoMid(poss, n - 2, mids);
  pts.push({ pos: poss[n - 1] + Math.floor((poss[n - 1] - mL) / 2), v: vals[n - 1].slice() });
  return pts;
}
function smoDeBoor(P, k, t) {
  const l = (a, b, f) => a + (b - a) * f;
  const x00 = l(P[0][0], P[1][0], t / k[1]), y00 = l(P[0][1], P[1][1], t / k[1]);
  const x01 = l(P[1][0], P[2][0], (t - k[1]) / (k[2] - k[1])), y01 = l(P[1][1], P[2][1], (t - k[1]) / (k[2] - k[1]));
  const x02 = l(P[2][0], P[3][0], (t - k[2]) / (k[3] - k[2])), y02 = l(P[2][1], P[3][1], (t - k[2]) / (k[3] - k[2]));
  const x10 = l(x00, x01, t / k[2]), y10 = l(y00, y01, t / k[2]);
  const x11 = l(x01, x02, (t - k[1]) / (k[3] - k[1])), y11 = l(y01, y02, (t - k[1]) / (k[3] - k[1]));
  const f = (t - k[1]) / (k[2] - k[1]);
  return [l(x10, x11, f), l(y10, y11, f)];
}
function smoNodes(win, ch, n) {
  const P = win.map(p => [p.pos, p.v[ch]]);
  const eq = (a, b) => a[0] === b[0] && a[1] === b[1];
  const LV = eq(P[0], P[1]) ? [P[2][0] - P[1][0], P[2][1] - P[1][1]] : P[0];
  const RV = eq(P[2], P[3]) ? [2 * P[2][0] - P[1][0], 2 * P[2][1] - P[1][1]] : P[3];
  const d = (a, b) => Math.pow((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2, SMOO_S * 0.5);
  const A = d(LV, P[1]), B = d(P[1], P[2]), C = d(P[2], RV);
  const k = [0, A, A + B, A + B + C];
  const pts = [LV, P[1], P[2], RV];
  const steps = Math.max(2 * n - 2, 2);
  const nodes = [[P[1][0], P[1][1]]];
  for (let j = 1; j <= steps; j++) nodes.push(smoDeBoor(pts, k, A + (j / steps) * B));
  nodes[nodes.length - 1] = [P[2][0], P[2][1]];
  return nodes;
}
function smoCompile(poss, vals, mids, nCh) {
  const pts = smoAugmented(poss, vals, mids);
  const wins = [];
  for (let k = 0; k + 3 < pts.length; k++) {
    const a = pts[k + 1].pos, b = pts[k + 2].pos;
    if (b <= a) continue;
    const win = [pts[k], pts[k + 1], pts[k + 2], pts[k + 3]];
    const n = b - a + 1;
    const tabs = [], los = [], his = [];
    for (let ch = 0; ch < nCh; ch++) {
      const nodes = smoNodes(win, ch, n);
      tabs.push(nodes);
      los.push(Math.min(nodes[0][1], nodes[nodes.length - 1][1]));
      his.push(Math.max(nodes[0][1], nodes[nodes.length - 1][1]));
    }
    wins.push({ a, b, tabs, los, his });
  }
  return wins;
}
function smoSample(wins, s, out) {
  let w = null;
  for (const win of wins) { if (s >= win.a && s < win.b) { w = win; break; } }
  if (!w) {
    if (!wins.length) return false;
    w = s < wins[0].a ? wins[0] : wins[wins.length - 1];
    if (s >= w.b) { for (let ch = 0; ch < out.length; ch++) out[ch] = w.tabs[ch][w.tabs[ch].length - 1][1]; return true; }
  }
  for (let ch = 0; ch < out.length; ch++) {
    const nodes = w.tabs[ch];
    let a = 0, b = nodes.length - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (nodes[m][0] <= s) a = m; else b = m; }
    const f = (s - nodes[a][0]) / (nodes[b][0] - nodes[a][0]);
    const v = nodes[a][1] + (nodes[b][1] - nodes[a][1]) * f;
    out[ch] = v < w.los[ch] ? w.los[ch] : v > w.his[ch] ? w.his[ch] : v;
  }
  return true;
}








const TWO_HALF_2STOP = { Perc: [0.8, -0.75], Lnr: [0.8, -0.75], Smoo: [0.35, -0.35] };
function twoHalf2(t, b, d) {
  if (t < 0.5) return (1 - 0.5 * b) * t + b * t * t;
  const h = t - 0.5;
  return 0.5 + (1 - 0.5 * d) * h + d * h * h;
}




function cmykGradientFill(l,width,height,max,codec){
  const desc=l&&l.fill&&l.fill.params&&l.fill.params.desc;
  const grad=desc&&desc.Grad;
  if(!grad||!Array.isArray(grad.Clrs)||grad.Clrs.length<2)return null;
  const method=desc.gradientsInterpolationMethod;
  const mk=method&&typeof method==='object'?method.value:method;
  let kind=mk?String(mk).trim():'Gcls';

  if(kind==='Stri')kind='Gcls';
  const nonClassic=kind==='Perc'||kind==='Lnr '||kind==='Lnr'||kind==='Smoo';
  if(kind!=='Gcls'&&!nonClassic)return null;
  let prof=null, toPCS=null, fromPCS=null;
  if(nonClassic){
    prof=codec&&codec.profile&&codec.profile.colorSpace==='CMYK'?codec.profile:null;
    toPCS=prof&&(prof.toPCS(0)||null);
    fromPCS=prof&&(prof.fromPCS(0)||null);
    if(!toPCS||!fromPCS)return null;
  }
  const trns=Array.isArray(grad.Trns)?grad.Trns:[];
  for(const t of trns){const o=t&&t.Opct;const v=o&&typeof o==='object'?+o.value:+o;if(Number.isFinite(v)&&Math.round(v)!==100)return null;}
  const uv=(v,d=0)=>v&&typeof v==='object'?(Number.isFinite(+v.value)?+v.value:d):(Number.isFinite(+v)?+v:d);
  const N=4096,lut=new Float32Array(N*4),poss=[],vals=[];


  const labRecs=nonClassic?[]:null;
  for(let k=0;k<grad.Clrs.length;k++){
    const st=grad.Clrs[k],c=st&&st['Clr '];
    if(!c)return null;
    let ink=null, inkFrac=null;
    if(c.__classID==='CMYC'){const v=['Cyn ','Mgnt','Ylw ','Blck'].map(key=>+c[key]);if(v.every(Number.isFinite)){ink=v.map(x=>Math.round(max*(1-Math.max(0,Math.min(100,x))/100)));inkFrac=v.map(x=>Math.max(0,Math.min(100,x))/100);}}
    else {
      let rgb=null;
      if(c.__classID==='RGBC')rgb=[+c['Rd  '],+c['Grn '],+c['Bl  ']];
      else if(c.__classID==='LbCl'||c.__classID==='LABC'){const o=[0,0,0];labFloatToRgb8(+c['Lmnc'],+c['A   '],+c['B   '],o);rgb=o;}
      if(rgb&&rgb.every(Number.isFinite)&&codec){const t=[0,0,0,0];codec.fromRgb8(Math.round(rgb[0]),Math.round(rgb[1]),Math.round(rgb[2]),t);ink=t.map(v=>Math.round(v*max/255));inkFrac=t.map(v=>1-Math.max(0,Math.min(255,v))/255);}
    }
    if(!ink)return null;
    poss.push(Number.isFinite(+st.Lctn)?+st.Lctn/4096:k/(grad.Clrs.length-1));
    vals.push(ink);
    if(nonClassic){
      const xyz=[0,0,0];toPCS(inkFrac,xyz);
      const q=packXyz16(xyz);
      labRecs.push(kind==='Lnr '||kind==='Lnr'?q:xyzD50ToPsLab(unpackXyz16(q)));
    }
  }
  const smooth=Math.max(0,Math.min(1,uv(desc.Grad.Intr,4096)/4096));
  const mids=grad.Clrs.map(st=>Number.isFinite(+st.Mdpn)?+st.Mdpn/100:0.5);
  const wins=kind==='Smoo'&&poss.length>2?smoCompile(poss.map(p=>Math.round(p*SMOO_SCALE)),labRecs,mids,3):null;
  const th=nonClassic&&poss.length===2?TWO_HALF_2STOP[kind]:null;
  const inkOut=[0,0,0,0];
  for(let k=0;k<N;k++){
    const t=k/(N-1);let i=0;while(i<poss.length-2&&t>poss[i+1])i++;
    const h=poss[i+1]-poss[i];let f=h>1e-9?Math.max(0,Math.min(1,(t-poss[i])/h)):1;
    f=gradientMidpoint(f,mids[(i+1)%mids.length]);
    let xyz=null;
    if(!nonClassic){
      const v=classicValue(vals,poss,i,f,smooth);
      for(let c=0;c<4;c++)lut[k*4+c]=v[c];
      continue;
    }
    if(th){

      const u=twoHalf2(f,th[0],th[1]);
      if(kind==='Lnr '||kind==='Lnr'){
        xyz=unpackXyz16([0,1,2].map(c=>Math.trunc(labRecs[0][c]+(labRecs[1][c]-labRecs[0][c])*u)&0xffff));
      } else {
        xyz=psLabToXyzD50([0,1,2].map(c=>labRecs[0][c]+(labRecs[1][c]-labRecs[0][c])*u));
        if(kind==='Perc')xyz=unpackXyz16(packXyz16(xyz));
      }
    } else if(kind==='Smoo'){
      let lab=[0,0,0];
      if(!smoSample(wins,t*SMOO_SCALE,lab))lab=labRecs[labRecs.length-1].slice();
      xyz=psLabToXyzD50(lab);
    } else if(kind==='Perc'){
      xyz=psLabToXyzD50(classicValue(labRecs,poss,i,f,1,true));
      xyz=unpackXyz16(packXyz16(xyz));
    } else {
      const ints=classicValue(labRecs,poss,i,f,1,false).map(v=>Math.trunc(v)&0xffff);
      xyz=unpackXyz16(ints);
    }
    fromPCS(xyz,inkOut);
    for(let c=0;c<4;c++){const ink=Math.max(0,Math.min(1,inkOut[c]));lut[k*4+c]=Math.round((1-ink)*max);}
  }
  const rawScale=uv(desc['Scl '],100),scale=Math.max(.01,(Math.abs(rawScale)>1000?rawScale/100:rawScale)/100);
  const T=gradientT(desc,width,height,scale,uv(desc.Ofst&&desc.Ofst.Hrzn,0)/100*width,uv(desc.Ofst&&desc.Ofst.Vrtc,0)/100*height);
  return {lut,T};
}

export function compositeCMYK(doc, width=doc.width, height=doc.height, opts={}) {
  const codec = opts.codec || null;
  const reasons=[];
  if(doc.mode!==4||![8,16].includes(doc.depth))reasons.push('仅支持8/16位CMYK');
  for(const [index,l] of doc.layers.entries()){
    if(l.group){


      const gm=l.mask&&!l.mask.disabled?l.mask:null;
      const gmOk=!gm||((l.nativePlanes?.[-2]||l.nativePlanes?.[-3]));
      const gkey=l.group.blendKey||'pass';
      const GROUP_OK=new Set(['pass','norm','mul ','scrn','dark','lite','diff','over','smud','sLit','hLit','vLit','lLit','pLit','hMix','idiv','lbrn','lddg','fsub','fdiv']);
      const passthrough=l.group.type!==3&&GROUP_OK.has(gkey)
        &&!l.effects&&!l.vectorMask&&!l.artboard&&gmOk;
      if(l.group.type!==3&&!passthrough)reasons.push(`图层${index}：组语义尚未接入（仅直通/普通混合组）`);
      continue;
    }
    if(l.hidden||l.opacity===0)continue;
    if(l.adjustment){
      if(CMYK_ADJ_IGNORED.has(l.adjustment.key))continue;
      if(!CMYK_ADJ_OK.has(l.adjustment.key))reasons.push(`图层${index}：调整${l.adjustment.key}尚未接入`);
      else if(l.adjustment.key==='grdm'&&adjustmentRenderParams(l.adjustment)?.method==='Smoo')reasons.push(`图层${index}：渐变映射的「平滑」方法尚未接入`);
      else if(l.blendMode&&!CMYK_ADJ_BLEND_OK.has(l.blendMode))reasons.push(`图层${index}：调整层混合模式${l.blendMode}尚未标定（CMYK 原生只放行 norm/mul，其余待 PS 判定后放宽）`);
      else if(l.mask&&!l.mask.disabled&&l.mask.width>0&&l.mask.height>0&&!(l.nativePlanes?.[-2]||l.nativePlanes?.[-3]))reasons.push(`图层${index}：调整层缺原生蒙版通道`);
    }
    if(l.fill){
      const fmax=doc.depth===16?65535:255;
      if(l.fill.params&&l.fill.params.desc&&l.fill.params.desc.Grad){
        if(!cmykGradientFill(l,doc.width,doc.height,fmax,codec))reasons.push(`图层${index}：渐变填充无法解析（不透明色标/CMYC·RGBC·LbCl；非经典方法需文档 CMYK 剖面）`);
      } else if(!cmykFillColor(l,fmax,codec))reasons.push(`图层${index}：填充色无法解析（需 CMYC 或带 codec 的 RGBC/LbCl）`);
    }
    if(l.effects||l.vectorMask||l.vectorStroke||l.artboard||l.blendIf||l.channelsOff||l.knockout)reasons.push(`图层${index}：效果/矢量/剪贴或高级混合尚未接入`);
    if(!MODES.has(l.blendMode||'norm'))reasons.push(`图层${index}：混合模式${l.blendMode}`);

    if(l.mask&&!l.mask.disabled&&(l.mask.feather||0)>0.2&&!(l.nativePlanes?.[-2]||l.nativePlanes?.[-3]))reasons.push(`图层${index}：羽化蒙版缺原生通道`);
    if(l.decodeWarnings?.length)reasons.push(`图层${index}：通道解码不完整`);
    const p=l.nativePlanes;
    const Type=doc.depth===16?Uint16Array:Uint8Array;
    if(l.width>0&&l.height>0&&([0,1,2,3].some(c=>!(p?.[c] instanceof Type)||p[c].length!==l.width*l.height)||p?.[-1]&&(!(p[-1] instanceof Type)||p[-1].length!==l.width*l.height)))reasons.push(`图层${index}：缺原生CMYK通道或类型/尺寸错误`);
  }
  if(reasons.length)return {supported:false,reasons};
  const max=doc.depth===16?65535:255,Type=doc.depth===16?Uint16Array:Uint8Array,n=width*height;
  const planes=Array.from({length:4},()=>new Type(n).fill(max)),alpha=new Type(n);


  let baseCov=null;




  const groupSpans=[],spanByEnd=new Map(),spanByHead=new Map(),skipGroup=new Set();
  for(let i=0;i<doc.layers.length;i++){
    const g=doc.layers[i].group;
    if(!g||g.type!==3)continue;
    let depth=1;
    for(let j=i+1;j<doc.layers.length;j++){
      const gj=doc.layers[j].group;
      if(!gj)continue;
      if(gj.type===3)depth++;
      else if(gj.type===1||gj.type===2){depth--;if(depth===0){const head=doc.layers[j],m=head.mask&&!head.mask.disabled?head.mask:null;
        const key=head.group.blendKey||'pass',op=head.opacity??255;
        const mode=key==='pass'?(op===255?'flatten':'passop'):'isol';
        const span={end:i,head:j,headLayer:head,mask:m,mp:head.nativePlanes?.[-2]||head.nativePlanes?.[-3]||null,
          mode,key,opacity:op,hidden:!!head.hidden,before:null};
        groupSpans.push(span);spanByEnd.set(i,span);spanByHead.set(j,span);
        if(mode==='isol'||span.hidden)for(let k=i+1;k<=j;k++)skipGroup.add(k);
        break;}}
    }
  }
  const featherCache=new WeakMap();
  const featherPlane=(mask,mp,layer)=>{if(!mp||!((mask.feather||0)>0.2))return null;
    const hit=featherCache.get(mask);if(hit&&hit.width===width&&hit.height===height)return hit;
    const g=new Uint8Array(mask.width*mask.height);
    if(max===255)g.set(mp.subarray(0,g.length));else for(let i=0;i<g.length;i++)g[i]=Math.round(mp[i]*255/max);
    const res=featherDensityPlane({gray:g,width:mask.width,height:mask.height,top:mask.top,left:mask.left,
      defaultColor:mask.defaultColor,relative:!!mask.relative,layerTop:layer?.bounds?.top||0,layerLeft:layer?.bounds?.left||0},
      {top:0,left:0,width,height},mask.feather,255);
    featherCache.set(mask,res);return res;};
  const spanMaskAt=(g,dx,dy)=>{if(!g.mask)return 1;
    const fp=featherPlane(g.mask,g.mp,g.headLayer);
    if(fp){let v=fp.gray[dy*width+dx]/255;if(g.mask.invert)v=1-v;const gd=g.mask.density==null?255:g.mask.density;if(gd<255)v=1-(1-v)*gd/255;return v;}
    const mx=dx-g.mask.left,my=dy-g.mask.top;let v=g.mask.defaultColor!=null?g.mask.defaultColor/255:1;
    if(mx>=0&&my>=0&&mx<g.mask.width&&my<g.mask.height&&g.mp)v=g.mp[my*g.mask.width+mx]/max;
    if(g.mask.invert)v=1-v;const gd=g.mask.density==null?255:g.mask.density;if(gd<255)v=1-(1-v)*gd/255;
    return v;};
  const groupMaskAt=(index,dx,dy)=>{let mv=1;for(const g of groupSpans){if(!g.mask||index<=g.end||index>=g.head)continue;
    mv*=spanMaskAt(g,dx,dy);}return mv;};
  for(let layerIndex=0;layerIndex<doc.layers.length;layerIndex++){
    const l=doc.layers[layerIndex];
    const span=spanByEnd.get(layerIndex);
    if(span&&span.hidden)continue;
    if(span&&span.mode==='passop'){
      span.before={planes:planes.map(p=>p.slice()),alpha:alpha.slice()};
      continue;
    }
    if(span&&span.mode==='isol'){
      const sub=compositeCMYK(Object.assign({},doc,{layers:doc.layers.slice(span.end+1,span.head)}),width,height,opts);
      if(!sub.supported)return {supported:false,reasons:['隔离组内层无法原生合成：'+(sub.reasons?sub.reasons[0]:'')]};
      const op=span.opacity/255;if(!(op>0))continue;
      for(let i=0;i<n;i++){
        const sa=sub.alpha[i]/max*op*spanMaskAt(span,i%width,(i/width)|0);
        if(!(sa>0))continue;
        const ba=alpha[i]/max,ao=sa+ba*(1-sa);
        for(let c=0;c<4;c++){
          const cb=planes[c][i]/max,cs=sub.planes[c][i]/max;
          const b=blendSeparableChannel(span.key,cb,cs);
          planes[c][i]=Math.round(max*((1-sa)*ba*cb+sa*((1-ba)*cs+ba*b))/ao);
        }
        alpha[i]=Math.round(ao*max);
      }
      continue;
    }
    const headSpan=spanByHead.get(layerIndex);
    if(headSpan&&headSpan.mode==='passop'&&headSpan.before){
      const b=headSpan.before,op=headSpan.opacity/255;
      for(let i=0;i<n;i++){
        const ba=b.alpha[i]/max,ca=alpha[i]/max,oa=ba*(1-op)+ca*op;
        if(!(oa>0)){for(let c=0;c<4;c++)planes[c][i]=max;alpha[i]=0;continue;}
        for(let c=0;c<4;c++)planes[c][i]=Math.round((b.planes[c][i]*ba*(1-op)+planes[c][i]*ca*op)/oa);
        alpha[i]=Math.round(oa*max);
      }
    }
    if(skipGroup.has(layerIndex))continue;
    if(l.group)continue;
    if(l.hidden||l.opacity===0)continue;
    if(l.adjustment){
      const ap=adjustmentRenderParams(l.adjustment);



      const adjOp=(l.opacity??255)/255, adjMask=l.mask&&!l.mask.disabled?l.mask:null, adjBlend=l.blendMode||'norm';

      const adjClip=l.clipping?baseCov:null;
      if(l.clipping&&!adjClip)return {supported:false,reasons:[`图层${doc.layers.indexOf(l)}：剪贴调整层缺少可裁剪的基底像素层`]};
      const gmApply=groupSpans.some(g=>layerIndex>g.end&&layerIndex<g.head);
      const adjBefore=(adjOp!==1||adjMask||adjBlend!=='norm'||adjClip||gmApply)?planes.map(p=>p.slice()):null;
      if(ap&&ap.type==='channelMixer'){
        applyMixerCMYK(planes,max,[ap.red,ap.green,ap.blue,ap.gray||{red:0,green:0,blue:0,constant:0}],width,height,ap.monochrome);
      } else if(ap&&ap.type==='gradientMap'){
        applyGradientMapCMYK(planes,max,buildCMYKGradientLut(ap,codec),width,height);
      } else if(ap&&ap.type==='posterize'){


        const lut=buildAdjustmentLut(ap).r;
        for(let c=0;c<4;c++)for(let i=0;i<width*height;i++){
          const ink=max-planes[c][i];
          planes[c][i]=max-lut[Math.round(ink*255/max)]*max/255;
        }
      } else if(ap&&ap.type==='curves'){






        const cp=l.adjustment&&l.adjustment.params||null;
        const list=cp&&(cp.extra&&cp.extra.length?cp.extra:(cp.channels||[]).map((c,i)=>({points:c.points,channelId:c.channelId??i})));
        const ptsOf=id=>{const e=list&&list.find(c=>c&&c.channelId===id);return e&&Array.isArray(e.points)&&e.points.length>=2?e.points:null;};
        const interp=ap.interpolation||'spline';
        const lutOf=pts=>buildAdjustmentLut({type:'curves',channels:{rgb:pts},interpolation:interp}).r;
        const compPts=ptsOf(0), comp=compPts?lutOf(compPts):null;
        const own=[1,2,3,4].map(id=>{const p4=ptsOf(id);return p4?lutOf(p4):null;});
        for(let c=0;c<4;c++){
          const t=own[c];
          for(let i=0;i<width*height;i++){
            const v=t?t[Math.round(planes[c][i]*255/max)]:Math.round(planes[c][i]*255/max);
            planes[c][i]=(comp?comp[v]:v)*max/255;
          }
        }
      } else if(ap&&ap.type==='levels'){
        const ch=(ap.channels&&(ap.channels.rgb||ap.channels.r))||{};
        const lut=new Uint8Array(256);
        const sin=ch.shadowInput??0, hin=ch.highlightInput??255, gamma=ch.gamma??1, sout=ch.shadowOutput??0, hout=ch.highlightOutput??255;
        for(let i=0;i<256;i++){
          let v=hin>sin?Math.min(1,Math.max(0,(i-sin)/(hin-sin))):0;
          if(gamma!==1)v=Math.pow(v,1/gamma);
          lut[i]=Math.max(0,Math.min(255,Math.round(v*(hout-sout)+sout)));
        }
        for(let c=0;c<4;c++)for(let i=0;i<width*height;i++)planes[c][i]=lut[Math.round(planes[c][i]*255/max)]*max/255;
      } else if(ap&&ap.type==='brightnessContrast'){


        const ramp=new Uint8ClampedArray(256*4);
        for(let i=0;i<256;i++){const q=i*4;ramp[q]=i;ramp[q+1]=i;ramp[q+2]=i;ramp[q+3]=255;}
        const outAdj=applyAdjustment(ramp,256,1,{type:'brightnessContrast',brightness:ap.brightness,contrast:ap.contrast,meanValue:ap.meanValue,useLegacy:ap.useLegacy});
        for(let c=0;c<4;c++)for(let i=0;i<width*height;i++)planes[c][i]=outAdj[Math.round(planes[c][i]*255/max)*4]*max/255;
      } else if(ap&&ap.type==='hueSaturation'){


        const n=width*height, scratch=new Uint8ClampedArray(n*4);
        for(let i=0;i<n;i++){const q=i*4;scratch[q]=Math.round(planes[0][i]*255/max);scratch[q+1]=Math.round(planes[1][i]*255/max);scratch[q+2]=Math.round(planes[2][i]*255/max);scratch[q+3]=255;}
        const outAdj=applyAdjustment(scratch,n,1,{type:'hueSaturation',hue:ap.hue,saturation:ap.saturation,lightness:ap.lightness});
        for(let i=0;i<n;i++){const q=i*4;planes[0][i]=outAdj[q]*max/255;planes[1][i]=outAdj[q+1]*max/255;planes[2][i]=outAdj[q+2]*max/255;}
      } else if(ap&&ap.type==='threshold'){



        for(let i=0;i<width*height;i++){
          const ink=[0,1,2,3].map(c=>max-planes[c][i]);
          const cmy=(0.299*ink[0]+0.587*ink[1]+0.114*ink[2])/max;
          const grey=max*(1-cmy)*(1-ink[3]/max);

          if(grey*255/max>=ap.level){ for(let c=0;c<4;c++)planes[c][i]=max; }
          else { planes[0][i]=max; planes[1][i]=max; planes[2][i]=max; planes[3][i]=0; }
        }
      } else if(ap&&ap.type==='selectiveColor'){


        const n=width*height, scratch=new Uint8ClampedArray(n*4);
        for(let i=0;i<n;i++){const q=i*4;scratch[q]=Math.round(planes[0][i]*255/max);scratch[q+1]=Math.round(planes[1][i]*255/max);scratch[q+2]=Math.round(planes[2][i]*255/max);scratch[q+3]=255;}
        const outAdj=applyAdjustment(scratch,n,1,ap);
        for(let i=0;i<n;i++){const q=i*4;planes[0][i]=outAdj[q]*max/255;planes[1][i]=outAdj[q+1]*max/255;planes[2][i]=outAdj[q+2]*max/255;}
      } else if(ap&&ap.type==='colorBalance'){


        const n=width*height, scratch=new Uint8ClampedArray(n*4);
        for(let i=0;i<n;i++){const q=i*4;scratch[q]=Math.round(planes[0][i]*255/max);scratch[q+1]=Math.round(planes[1][i]*255/max);scratch[q+2]=Math.round(planes[2][i]*255/max);scratch[q+3]=255;}
        const outAdj=applyAdjustment(scratch,n,1,ap);
        for(let i=0;i<n;i++){const q=i*4;planes[0][i]=outAdj[q]*max/255;planes[1][i]=outAdj[q+1]*max/255;planes[2][i]=outAdj[q+2]*max/255;}
      } else if(ap&&ap.type==='invert'){

        for(let c=0;c<4;c++)for(let i=0;i<width*height;i++)planes[c][i]=max-planes[c][i];
      }
      if(adjBefore){
        const amp=l.nativePlanes?.[-2]||l.nativePlanes?.[-3]||null, md=adjMask&&adjMask.defaultColor!=null?adjMask.defaultColor/255:1;
        const afp=adjMask?featherPlane(adjMask,amp,l):null;
        for(let i=0;i<n;i++){
          let mv=1;
          if(adjMask){
            const dx=i%width,dy=(i/width)|0;
            if(afp)mv=afp.gray[dy*width+dx]/255;
            else{
              const mx=adjMask.relative?dx-adjMask.left:dx-adjMask.left, my=adjMask.relative?dy-adjMask.top:dy-adjMask.top;
              mv=(mx>=0&&my>=0&&mx<adjMask.width&&my<adjMask.height&&amp)?amp[my*adjMask.width+mx]/max:md;
            }
            if(adjMask.invert)mv=1-mv;const ad=adjMask.density==null?255:adjMask.density;if(ad<255)mv=1-(1-mv)*ad/255;
          }
          const eff=adjOp*mv*(adjClip?adjClip(i%width,(i/width)|0):1)*groupMaskAt(layerIndex,i%width,(i/width)|0);
          if(eff>=1&&adjBlend==='norm')continue;
          for(let c=0;c<4;c++){
            const cb=adjBefore[c][i]/max, cs=planes[c][i]/max;
            const blended=Math.round(blendSeparableChannel(adjBlend,cb,cs)*max);
            planes[c][i]=Math.round(adjBefore[c][i]+(blended-adjBefore[c][i])*eff);
          }
        }
      }
      continue;
    }
    let ll=l;
    if(l.fill){
      let np=null;
      if(l.fill.params&&l.fill.params.desc&&l.fill.params.desc.Grad){
        const gf=cmykGradientFill(l,width,height,max,codec);
        if(!gf)return {supported:false,reasons:[`图层${doc.layers.indexOf(l)}：渐变填充无法解析`]};
        np={0:new Type(n),1:new Type(n),2:new Type(n),3:new Type(n),[-1]:new Type(n).fill(max)};
        for(let y=0;y<height;y++)for(let x=0;x<width;x++){
          const t=gf.T(x,y),qi=Math.max(0,Math.min(4095,Math.round(t*4095)))*4,i=y*width+x;
          np[0][i]=gf.lut[qi];np[1][i]=gf.lut[qi+1];np[2][i]=gf.lut[qi+2];np[3][i]=gf.lut[qi+3];
        }
      } else {
        const fc=cmykFillColor(l,max,codec);
        if(!fc)return {supported:false,reasons:[`图层${doc.layers.indexOf(l)}：填充色无法解析`]};
        np={0:new Type(n).fill(fc[0]),1:new Type(n).fill(fc[1]),2:new Type(n).fill(fc[2]),3:new Type(n).fill(fc[3]),[-1]:new Type(n).fill(max)};
      }
      if(l.nativePlanes?.[-2])np[-2]=l.nativePlanes[-2];
      if(l.nativePlanes?.[-3])np[-3]=l.nativePlanes[-3];
      ll={...l,width,height,bounds:{top:0,left:0,bottom:height,right:width},nativePlanes:np};
    }
    if(!(ll.width>0&&ll.height>0))continue;

    const fillScale=(ll.fillOpacity??255)/255, diffSplit=doc.depth===8&&ll.blendMode==='diff';
    const p=ll.nativePlanes,opacity=(ll.opacity??255)/255*(diffSplit?1:fillScale),mask=ll.mask;
    const lfp=mask&&!mask.disabled?featherPlane(mask,p[-2]||p[-3],ll):null;
    for(let y=0;y<ll.height;y++)for(let x=0;x<ll.width;x++){
      const dx=x+ll.bounds.left,dy=y+ll.bounds.top;if(dx<0||dy<0||dx>=width||dy>=height)continue;
      const si=y*l.width+x,di=dy*width+dx;let sa=(p[-1]?p[-1][si]/max:1)*opacity;
      if(mask&&!mask.disabled){
        const mx=mask.relative?x-mask.left:dx-mask.left,my=mask.relative?y-mask.top:dy-mask.top;
        let mv;
        if(lfp)mv=lfp.gray[dy*width+dx]/255;
        else{
          const mp=p[-2]||p[-3];mv=mask.defaultColor==null?1:mask.defaultColor/255;
          if(mx>=0&&my>=0&&mx<mask.width&&my<mask.height){if(!mp)return {supported:false,reasons:['缺原生蒙版通道']};mv=mp[my*mask.width+mx]/max;}
        }
        if(mask.invert)mv=1-mv;const ld=mask.density==null?255:mask.density;if(ld<255)mv=1-(1-mv)*ld/255;
        sa*=mv;
      }
      sa*=groupMaskAt(layerIndex,dx,dy);
      if(ll.clipping){if(!baseCov)return {supported:false,reasons:['剪贴像素层缺少可裁剪的基底像素层']};sa*=baseCov(dx,dy);}
      if(!(sa>0))continue;const ba=alpha[di]/max,ao=sa+ba*(1-sa);


      if(doc.depth===8&&l.blendMode==='diff'&&((p[-1]?p[-1][si]/max:1)!==1||alpha[di]!==max))return {supported:false,reasons:['8位差值的透明覆盖原生规则尚未标定']};

      for(let c=0;c<4;c++){
        const cb=planes[c][di]/max,csRaw=p[c][si]/max,cs=diffSplit?csRaw*fillScale:csRaw,b=blendSeparableChannel(l.blendMode||'norm',cb,cs);
        planes[c][di]=Math.round(max*((1-sa)*ba*cb+sa*((1-ba)*cs+ba*b))/ao);
      }
      alpha[di]=Math.round(ao*max);
    }
    if(!l.clipping){
      const bL=l.bounds.left,bT=l.bounds.top,bW=l.width,bH=l.height,bA=p[-1]||null;
      baseCov=(dx,dy)=>{const x=dx-bL,y=dy-bT;if(x<0||y<0||x>=bW||y>=bH)return 0;return bA?bA[y*bW+x]/max:1;};
    }
  }
  return {supported:true,planes,alpha,width,height,depth:doc.depth,max};
}
export function cmykCompositeRGBA(native, codec) {
  if(!native.supported)throw new Error('缺可用原生CMYK合成');
  const data=new Uint8ClampedArray(native.width*native.height*4),tmp=[0,0,0];
  for(let i=0;i<native.alpha.length;i++){
    if(codec)codec.toRgb8(native.planes,i,tmp,native.max);
    else for(let c=0;c<3;c++)tmp[c]=255-Math.min(255,(2-(native.planes[c][i]+native.planes[3][i])/native.max)*255);
    for(let c=0;c<3;c++)data[i*4+c]=tmp[c];data[i*4+3]=native.alpha[i]*255/native.max;
  }
  return {data,width:native.width,height:native.height};
}
export function sampleCMYK(native,x,y,size=1) {
  if(!native?.supported)return null;
  x=Math.floor(x);y=Math.floor(y);const half=Math.floor(size/2),sum=[0,0,0,0];let weight=0;
  for(let dy=-half;dy<=half;dy++)for(let dx=-half;dx<=half;dx++){
    const xx=x+dx,yy=y+dy;if(xx<0||yy<0||xx>=native.width||yy>=native.height)continue;
    const i=yy*native.width+xx,a=native.alpha[i]/native.max;if(!a)continue;
    for(let c=0;c<4;c++)sum[c]+=(1-native.planes[c][i]/native.max)*100*a;weight+=a;
  }
  return weight?sum.map(v=>v/weight):x>=0&&y>=0&&x<native.width&&y<native.height?[0,0,0,0]:null;
}






import './25-presets-actions-wiring.js';   
import { parsePsdRaster, compositeAll, parsePsdFull } from "../../../core/app.js";
import { currentPatternId } from '../presets-panels.js';



import { shell } from '../shell.js';
import { proWarpNotice } from '../pro.js';
import { $, EDIT, applyEdits, ensureLazy } from './01-boot.js';
import {
  LP, doc, docH, docName, docStack, docW, layerDeletes, layerRenames, layerTextEdits, layerTree, li, maskPaint,
  origBuffer, textStyleEdits,
} from './02-doc-state.js';
import { actRecord, structuralBegin, structuralDone } from './03-history.js';
import { docSizeBase } from './08-doc-size.js';
import { gradPresetModel } from './11-paint-common.js';
import { hasAnyEdits, refreshAll } from './20-snap-smart-object.js';
import {
  decodeImageFile, initDocument, isImageFileName, restoreLazySource, stubWithPendingRecordEdits,
} from './21-load-document.js';
import { layerOrderView, selLayer, selLayers, set_selLayer } from './23-layers-panel.js';
import { allLayerOps, humanEditError } from './24-layer-ops-queue.js';
import {
  buildGradientEditor, gradClone, gradModelStops, gradNewModel, setLayerBlend, setLayerOpacity,
} from './27-gradient-editor.js';
import { bgRGB, fgRGB, hexOf } from './31-selection-brush.js';
import { buildPsdBuffer, ensureStructuralBase, setWaitCursor } from './48-info-export.js';
import { textDescEdits } from './52-alpha-text-menu.js';


const hasMaskWrite = () => Object.keys(maskPaint).length > 0 || allLayerOps().some(o =>
  o.op === 'addLayerMask' || o.op === 'replaceLayerMask' || o.op === 'deleteLayerMask' ||
  o.op === 'applyLayerMask' || o.op === 'setLayerMaskPixels');


const hasTextWrite = () => Object.keys(layerTextEdits).length > 0
  || Object.keys(textStyleEdits).length > 0 || Object.keys(textDescEdits).length > 0;



const docSizePending = () => {
  try {
    const b = docSizeBase;
    return !!(b && (docW !== b.w || docH !== b.h));
  } catch { return false; }
};







const FILL_LAYER_LABEL = { solid: '纯色', gradient: '渐变', pattern: '图案' };
export let fillDlgState = null;


export function docPatterns(){
  const list = (doc && doc.patterns) || [];
  return list.map(p => ({ id: p.id, name: p.name || p.id })).filter(p => p.id);
}
export async function openNewFillDialog(kind, preset){
  if (li || !doc || !origBuffer) return false;
  if (!await ensureLazy(EDIT, '新建填充图层')) return false;
  const pats = docPatterns();
  if (kind === 'pattern' && !pats.length) {
    $('#notice').textContent = '图案库是空的：先用「编辑 › 定义图案…」定义一个图案，或在图案面板里导入 .pat。';
    return false;
  }
  fillDlgState = {
    kind,
    color: hexOf(fgRGB),
    grad: { type: 'linear', angle: 90, reverse: false, dither: true, model: gradNewModel(fgRGB.slice(), bgRGB.slice()) },
    pattern: (preset && kind === 'pattern' && pats.some(p => p.id === preset)) ? preset
      : pats.some(p => p.id === currentPatternId()) ? currentPatternId() : (pats[0] ? pats[0].id : ''),
    scale: 100,
  };
  if (preset && kind === 'gradient') fillDlgState.grad.model = gradClone(gradPresetModel(preset));
  renderNewFillDialog();
  const dlg = $('#fillDlg');
  if (!dlg.open) { if (dlg.showModal) { try { dlg.showModal(); } catch { dlg.setAttribute('open', ''); } } else dlg.setAttribute('open', ''); }
  return true;
}
export function renderNewFillDialog(){
  const S = fillDlgState; if (!S) return;
  $('#fillTitle').textContent = `新建${FILL_LAYER_LABEL[S.kind]}填充图层`;
  const body = $('#fillBody'); body.innerHTML = '';
  const mk = (tag, props = {}) => Object.assign(document.createElement(tag), props);
  const row = (label, ...els) => { const r = mk('div', { className: 'arow' }); r.append(mk('label', { className: 'k', textContent: label }), ...els); body.append(r); return r; };
  if (S.kind === 'solid') {
    const c = mk('input', { type: 'color', value: S.color, id: 'fillColor' });
    c.oninput = () => { S.color = c.value; };
    row('颜色', c);
  } else if (S.kind === 'gradient') {
    const sel = mk('select', { id: 'fillGradType' });
    for (const [v, t] of [['linear', '线性'], ['radial', '径向'], ['angle', '角度'], ['reflected', '对称'], ['diamond', '菱形']])
      sel.append(mk('option', { value: v, textContent: t }));
    sel.value = S.grad.type;
    sel.onchange = () => { S.grad.type = sel.value; };
    row('样式', sel);
    const a = mk('input', { type: 'number', min: -360, max: 360, step: 1, value: S.grad.angle, id: 'fillGradAngle' });
    a.onchange = () => { S.grad.angle = Math.max(-360, Math.min(360, +a.value || 0)); };
    row('角度', a, mk('span', { className: 'k', textContent: '度', style: 'width:auto;flex:none' }));
    
    const host = mk('div');
    host.id = 'fillGradEditor';
    buildGradientEditor(host, S.grad.model, () => {});
    body.append(host);
    const rv = mk('input', { type: 'checkbox', checked: S.grad.reverse, id: 'fillGradRev' });
    rv.onchange = () => { S.grad.reverse = rv.checked; };
    row('反向', rv);
  } else {
    const sel = mk('select', { id: 'fillPattern' });
    for (const p of docPatterns()) sel.append(mk('option', { value: p.id, textContent: p.name }));
    sel.value = S.pattern;
    sel.onchange = () => { S.pattern = sel.value; };
    row('图案', sel);
    const sc = mk('input', { type: 'number', min: 1, max: 1000, step: 1, value: S.scale, id: 'fillScale' });
    sc.onchange = () => { S.scale = Math.max(1, Math.min(1000, +sc.value || 100)); };
    row('缩放', sc, mk('span', { className: 'k', textContent: '%', style: 'width:auto;flex:none' }));
  }
  $('#fillNotes').innerHTML = '';
  $('#fillNotes').append(mk('div', { className: 'anote plain',
    textContent: '填充图层铺满整个画布、没有自己的像素；要限定范围就在它上面加图层蒙版。这是结构性改动，确定后会写入文档并重新载入。' }));
}
export async function commitNewFillLayer(){
  const S = fillDlgState; if (!S || !doc || !origBuffer) return false;
  const dirty = hasAnyEdits();
  const d = $('#fillDlg'); if (d.close) { try { d.close(); } catch { d.removeAttribute('open'); } } else d.removeAttribute('open');
  $('#err').textContent = '';
  try {
    const prev = structuralBegin();
    let base = await ensureStructuralBase(origBuffer);
    if (dirty) { const built = await buildPsdBuffer({ fast: true }); base = built.buf; }
    base = await ensureStructuralBase(base);
    let baseLayerCount = doc.layers.length;
    try { baseLayerCount = parsePsdFull(base).layers.length; } catch {}
    const at = Math.min(selLayer >= 0 ? selLayer + 1 : baseLayerCount, baseLayerCount);
    const op = { op: 'addFillLayer', kind: S.kind, at, name: FILL_LAYER_LABEL[S.kind] + '填充' };
    if (S.kind === 'solid') op.color = S.color;
    else if (S.kind === 'gradient') op.gradient = {
      type: S.grad.type, angle: S.grad.angle, reverse: S.grad.reverse, dither: S.grad.dither,
      ...gradModelStops(S.grad.model),
    };
    else op.pattern = { name: (docPatterns().find(p => p.id === S.pattern) || {}).name || S.pattern, id: S.pattern, scale: S.scale };
    const fops = [op];
    if (LP && LP.opts.defaultMask) fops.push({ op: 'addLayerMask', index: at, fill: 'reveal', compact: docW * docH > 64e6, bounds: { top: 0, left: 0, bottom: docH, right: docW }, defaultColor: 255 });   
    const r = applyEdits(base, fops);
    await initDocument(r.buffer, docName, { nested: docStack.length > 0 });
    set_selLayer(Math.min(at, doc.layers.length - 1));
    refreshAll(false);
    structuralDone(prev, `新建${FILL_LAYER_LABEL[S.kind]}填充图层`);
    const msg = `已新建${FILL_LAYER_LABEL[S.kind]}填充图层（第 ${at} 层）：结构性改动，已写入文档并重新载入。`;
    $('#notice').textContent = msg; shell.status(msg);
    fillDlgState = null;
    return true;
  } catch (e) {
    $('#err').textContent = `新建${FILL_LAYER_LABEL[S.kind]}填充图层没能完成：` + humanEditError(e && e.message || e);
    fillDlgState = null;
    return false;
  }
}
$('#fillOk').onclick = () => commitNewFillLayer();
$('#fillCancel').onclick = () => { fillDlgState = null; const d = $('#fillDlg'); if (d.close) { try { d.close(); } catch { d.removeAttribute('open'); } } else d.removeAttribute('open'); };
$('#fillDlg').addEventListener('cancel', ev => { ev.preventDefault(); $('#fillCancel').onclick(); });












export async function newGroupUI(){
  if (li || !doc || !origBuffer) return;
  const dirty = hasAnyEdits();
  $('#err').textContent = '';
  try {
    if (!await ensureLazy(EDIT, '新建组')) return;
    const prev = structuralBegin();
    let base = await ensureStructuralBase(origBuffer);
    const lazyRaster0 = doc.layers.find(l => l && l.lazyRasterSource);
    if (dirty && (!lazyRaster0 || hasMaskWrite() || hasTextWrite() || docSizePending())) { const built = await buildPsdBuffer({ fast: true }); base = built.buf; }
    else base = stubWithPendingRecordEdits(base);
    base = await ensureStructuralBase(base);
    const view = layerOrderView();
    let at = view.order.length;                       
    const node = selLayer >= 0 ? view.nodes[selLayer] : null;
    if (node && node.block) at = view.order.indexOf(node.block.ids[node.block.ids.length - 1]) + 1;
    const nGroups = layerTree.flat.filter(l => l.groupType === 1 || l.groupType === 2).length;
    const r = applyEdits(base, [{ op: 'newGroup', at, name: '组 ' + (nGroups + 1) }]);
    const headerIndex = (r.results && r.results[0] && r.results[0].headerIndex) ?? at + 1;
    await initDocument(r.buffer, docName, { nested: docStack.length > 0 });
    selLayers.clear();
    set_selLayer(Math.min(headerIndex, doc.layers.length - 1));
    refreshAll(false);
    structuralDone(prev, '新建组');
    $('#notice').textContent = '已新建空组（要把图层编组请选中后按 ⌘/Ctrl+G）';
  } catch (e) {
    $('#err').textContent = '新建组没能完成：' + humanEditError(e && e.message || e);
  }
}
export async function groupSelectedUI(){
  if (li || !doc || !origBuffer) return;
  const picks = [...selLayers].filter(i => i >= 0 && i < doc.layers.length && !layerDeletes.has(i)).sort((a, b) => a - b);
  if (!picks.length && selLayer >= 0) picks.push(selLayer);
  if (!picks.length) return;
  const bad = picks.find(i => {


    const n = layerTree.flat[i], gt = n ? n.groupType : (doc.layers[i]?.group?.type ?? null);
    return gt === 3;
  });
  if (bad != null) { $('#notice').textContent = '分隔记录不能编组：请选图层或组头（组头会带着整个组编进新组）。'; return; }
  const dirty = hasAnyEdits();
  $('#err').textContent = '';
  try {
    if (!await ensureLazy(EDIT, '图层编组')) return;
    const prev = structuralBegin();
    let base = await ensureStructuralBase(origBuffer);



    const lazyRaster0 = doc.layers.find(l => l && l.lazyRasterSource);
    if (dirty && (!lazyRaster0 || hasMaskWrite() || hasTextWrite() || docSizePending())) { const built = await buildPsdBuffer({ fast: true }); base = built.buf; }
    else base = stubWithPendingRecordEdits(base);
    base = await ensureStructuralBase(base);
    const nGroups = layerTree.flat.filter(l => l.groupType === 1 || l.groupType === 2).length;
    const r = applyEdits(base, [{ op: 'groupLayers', indices: picks, name: '组 ' + (nGroups + 1) }]);
    const headerIndex = (r.results && r.results[0] && r.results[0].headerIndex) ?? picks[picks.length - 1] + 2;
    await initDocument(r.buffer, docName, { nested: docStack.length > 0 });
    selLayers.clear();
    set_selLayer(Math.min(headerIndex, doc.layers.length - 1));      
    refreshAll(false);
    structuralDone(prev, '图层编组');
    $('#notice').textContent = `已把 ${picks.length} 个图层编进新组`;
  } catch (e) {
    $('#err').textContent = '编组没能完成：' + humanEditError(e && e.message || e);
  }
}
export async function ungroupSelectedUI(){
  if (li || !doc || !origBuffer || selLayer < 0) return;
  const view = layerOrderView();
  const node = view.nodes[selLayer];
  let header = null, divider = null, keep = selLayer;
  if (node && node.group) { header = selLayer; divider = node.block.ids[0]; keep = node.block.ids[1] ?? selLayer; }
  else if (node && node.parent != null) { header = node.parent; divider = view.nodes[header] && view.nodes[header].block.ids[0]; }
  else { $('#notice').textContent = '这个图层不在任何组里。'; return; }
  if (divider == null || header == null) { $('#err').textContent = '这个组的分隔记录不完整，不敢拆（文件结构异常）。'; return; }
  const dirty = hasAnyEdits();
  $('#err').textContent = '';
  try {
    if (!await ensureLazy(EDIT, '取消编组')) return;
    const prev = structuralBegin();
    let base = await ensureStructuralBase(origBuffer);
    if (dirty) { const built = await buildPsdBuffer({ fast: true }); base = built.buf; }
    base = await ensureStructuralBase(base);
    const order = [];
    for (let k = 0; k < doc.layers.length; k++) if (k !== header && k !== divider) order.push(k);
    const r = applyEdits(base, [{ op: 'reorderLayers', order }]);
    await initDocument(r.buffer, docName, { nested: docStack.length > 0 });
    set_selLayer(Math.max(0, keep - (keep > divider ? 1 : 0)));  
    refreshAll(false);
    structuralDone(prev, '取消图层编组');
    $('#notice').textContent = '已取消编组：组成员原地保留，结构性改动，已重新载入。';
  } catch (e) {
    $('#err').textContent = '取消编组没能完成：' + humanEditError(e && e.message || e);
  }
}


export function nextLayerName(prefix){
  let n = 0;
  const re = new RegExp('^' + prefix + ' (\\d+)$');
  for (let i = 0; i < (doc ? doc.layers.length : 0); i++) {
    const nm = layerRenames[i] || (layerTree && layerTree.flat && layerTree.flat[i] && layerTree.flat[i].name) || doc.layers[i].name || '';
    const m = re.exec(String(nm)); if (m) n = Math.max(n, +m[1]);
  }
  return prefix + ' ' + (n + 1);
}




export async function createLayerUI(opts = {}){
  if (opts && opts.type) opts = {};                 
  if (li || !doc || !origBuffer) return;
  if (!await ensureLazy(EDIT, '新建图层')) return;
  const dirty = hasAnyEdits();
  $('#err').textContent = '';
  setWaitCursor(true, '正在处理当前视图…');
  try {
    const prev = structuralBegin();
    const lazyRaster = doc?.layers?.find(l => l?.lazyRasterSource);
    const lazyIdx = lazyRaster ? doc.layers.indexOf(lazyRaster) : -1;


    let base = await ensureStructuralBase(origBuffer);




    if (dirty && (!lazyRaster || hasMaskWrite() || hasTextWrite() || docSizePending())) { const built = await buildPsdBuffer({ fast: true }); base = built.buf; }
    else base = stubWithPendingRecordEdits(base);
    base = await ensureStructuralBase(base);
    let baseLayerCount = doc.layers.length;
    try { baseLayerCount = parsePsdFull(base).layers.length; } catch {}
    const at = Math.min(selLayer >= 0 ? selLayer + 1 : baseLayerCount, baseLayerCount);
    const name = opts.name || nextLayerName('图层');
    const r = applyEdits(base, [{ op: 'createLayer', at, name }]);
    await initDocument(r.buffer, docName, { nested: docStack.length > 0 });


    if (lazyRaster) { try { restoreLazySource(lazyRaster, lazyIdx); } catch (e) { console.warn('[新建图层] 惰性原图恢复失败', e); } }
    set_selLayer(Math.min(at, doc.layers.length - 1));
    
    if (opts.opacity != null) setLayerOpacity(selLayer, Math.round(Math.max(0, Math.min(100, opts.opacity)) * 2.55));
    if (opts.mode && opts.mode !== 'norm') setLayerBlend(selLayer, opts.mode);
    refreshAll(false);
    structuralDone(prev, '新建图层');
    actRecord('newLayer', { name, opacity: opts.opacity, mode: opts.mode });
    $('#notice').textContent = `已新建空图层「${name}」`;
  } catch (e) {
    $('#err').textContent = '新建图层没能完成：' + humanEditError(e && e.message || e);
  } finally {
    setWaitCursor(false);
  }
}


export async function placeEmbeddedUI(file){
  if (!file || li || !doc || !origBuffer) return false;
  const target = origBuffer;
  if (!await ensureLazy(EDIT, '置入图像')) return false;
  let image = null;
  try {
    let source;
    if (isImageFileName(file)) {
      image = await decodeImageFile(file);
      const cv = document.createElement('canvas'); cv.width = image.width; cv.height = image.height;
      cv.getContext('2d').drawImage(image, 0, 0);
      source = { data: cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, width: cv.width, height: cv.height };
    } else {
      const bytes = await file.arrayBuffer();
      const parsed = await parsePsdRaster(bytes, { strictChannels: true });
      const surf = compositeAll(parsed, parsed.width, parsed.height, new Map());
      source = { data: surf.data, width: surf.width, height: surf.height };
    }
    
    if (origBuffer !== target || li) throw new Error('文档已切换，请重新置入');
    const scale = Math.min(1, docW / source.width, docH / source.height);
    const w = Math.max(1, Math.round(source.width * scale)), h = Math.max(1, Math.round(source.height * scale));
    const left = Math.floor((docW - w) / 2), top = Math.floor((docH - h) / 2);
    const bounds = { left, top, right: left + w, bottom: top + h };
    let pixels = source.data;
    if (w !== source.width || h !== source.height) {
      const cv = document.createElement('canvas'); cv.width = source.width; cv.height = source.height;
      cv.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(source.data), source.width, source.height), 0, 0);
      const small = document.createElement('canvas'); small.width = w; small.height = h;
      small.getContext('2d').drawImage(cv, 0, 0, w, h);
      pixels = small.getContext('2d').getImageData(0, 0, w, h).data;
    }
    const prev = structuralBegin();
    let base = await ensureStructuralBase(origBuffer);
    if (hasAnyEdits()) base = (await buildPsdBuffer({ fast: true })).buf;
    base = await ensureStructuralBase(base);
    const at = selLayer >= 0 ? selLayer + 1 : doc.layers.length;
    const name = file.name.replace(/\.[^.]+$/, '') || '置入对象';
    const r = applyEdits(base, [
      { op: 'createLayer', at, name },
      { op: 'replaceLayerPixels', index: at, rgba: { data: pixels, width: w, height: h }, bounds },
    ]);
    await initDocument(r.buffer, docName, { nested: docStack.length > 0 });
    set_selLayer(at); selLayers.clear(); refreshAll(false);
    structuralDone(prev, '置入图像');
    $('#err').textContent = '';
    shell.status(`已置入「${name}」为像素图层（${source.width}×${source.height}）`);
    return true;
  } catch (e) {
    if (e.message !== 'CANCELLED') $('#err').textContent = '置入没能完成：' + humanEditError(e.message || e);
    return false;
  } finally { if (image && image.close) image.close(); }
}





export function warpLayerUI(){ return proWarpNotice('warp'); }
export function convertToSmartObjectUI(){ return proWarpNotice('warp'); }
export function convertBlocksToSmartObjectUI(){ return proWarpNotice('warp'); }

export const PARAM_MAX_DEFAULT = 12;
export const ENUM_LABELS = {
  BlnM: { Nrml: '正常', Dslv: '溶解', Drkn: '变暗', Mltp: '正片叠底', CBrn: '颜色加深', linearBurn: '线性加深', darkerColor: '深色',
          Lghn: '变亮', Scrn: '滤色', CDdg: '颜色减淡', linearDodge: '线性减淡', lighterColor: '浅色', Ovrl: '叠加', SftL: '柔光',
          HrdL: '强光', vividLight: '亮光', linearLight: '线性光', pinLight: '点光', hardMix: '实色混合', Dfrn: '差值', Xclu: '排除',
          blendSubtraction: '减去', blendDivide: '划分', 'H   ': '色相', Strt: '饱和度', 'Clr ': '颜色', Lmns: '明度' },
  FStl: { InsF: '内部', OutF: '外部', CtrF: '居中' },
  
  gradientInterpolationMethodType: { Perc: '可感知', 'Lnr ': '线性', Gcls: '古典', Smoo: '平滑', Stri: '条纹' },
  FrFl: { SClr: '颜色', GrFl: '渐变', Ptrn: '图案' },
  BETE: { SfBL: '平滑', PrBL: '雕刻清晰', Slmt: '雕刻柔和' },
  BESl: { InrB: '内斜面', OtrB: '外斜面', Embs: '浮雕效果', PlEb: '枕状浮雕', strokeEmboss: '描边浮雕' },
  BESs: { 'In  ': '上', 'Out ': '下' },     
  IGSr: { SrcE: '边缘', SrcC: '居中' },
  Md: {},
};

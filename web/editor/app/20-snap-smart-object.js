




import './19-free-transform.js';
import { DOCS } from '../documents.js';   
import { multiplyLayerMask, vectorStrokeRenderParams } from "../../../core/app.js";


import { DOC_EXT } from '../layerb.js';
import { pathBounds } from '../property-panel.js';
import { shell } from '../shell.js';

import { $, QUADM } from './01-boot.js';
import {
  LP, LX, doc, docH, docLabel, docName, docStack, docW, globalLightDirty, gridOpts, guides, guidesVisible,
  layerDeletes, layerDupes, layerEdits, layerRenames, layerReorder, layerTextEdits, layerTransforms, layerTree,
  li, maskPaint, origBuffer, pixelPaint, set_layerReorder, soBaked, soEdits, soRepl, textCrops, textOverlay,
  textRenders, textStyleEdits, vpDirty,
} from './02-doc-state.js';
import {
  actRecord, beginLayerEdit, docHistLock, docHistory, endLayerEdit, pushDocHistory, set_docHistLock,
  set_layerEditInProgress, structuralBegin, structuralDone, updateUndoButtons,
} from './03-history.js';
import { fitStage } from './04-view-chrome.js';
import { layerSelBBox } from './06-view-zoom-move.js';
import { isVectorOnlyLayer, moveDrag, syncLayerRowSel } from './07-nav-histogram.js';
import { docResolution, docResolutionBase, docSizeBase } from './08-doc-size.js';
import { cropState } from './10-crop.js';
import { savedPathsDirty, workPathDirty } from './17-shape-pen.js';
import { moveLockWhy, sayLocked, tfState } from './19-free-transform.js';
import { buildTabs, initDocument } from './21-load-document.js';
import { layerOrderView, renderLayerPanel, selLayer, selLayers, set_selLayer } from './23-layers-panel.js';
import { countLayerOps, humanEditError, maskStructOp, opField, renderProps } from './24-layer-ops-queue.js';
import {
  batchTargets, getPropertyTransformValues, getTransformValues, setLayerPos, setShapePropertyTransform,
  transformChanged,
} from './28-layer-props-transform.js';
import { displayOrder } from './29-scrubby-live.js';
import { paintStates, renderPreviewOnly } from './30-render.js';
import { toolData } from './31-selection-brush.js';
import { allSlices, sliceOpts, sliceRect, userSlices } from './34-perspective-crop-slice.js';
import { syncArtboardPad } from './36-clipboard-frame.js';
import { isU8 } from './38-brush-engine.js';
import { effPathSubpaths } from './44-vector-path.js';
import { dispThr, drawGizmo } from './46-smart-filter-panel.js';
import { closeInlineText } from './47-canvas-context-menu.js';
import { buildPsdBuffer, setWaitCursor } from './48-info-export.js';
import { textDescEdits } from './52-alpha-text-menu.js';
import { textSheetsForExport } from './57-layer-style-text-path.js';






export let snapOn = true;
export function set_snapOn(v) { return (snapOn = v); }   
export const snapTo = { documentBounds: true, guides: true, layers: true, grid: true, slices: true };

function userSlicesSafe(){ try { return (userSlices() || []).map(s => sliceRect(s)).filter(r => r && r.w > 0); } catch { return []; } }
export let snapLines = [];                     
export function set_snapLines(v) { return (snapLines = v); }   
export function snapTargets(exceptIdx, opts = {}){
  const xs = [], ys = [];
  if (!doc) return { xs, ys };
  

  const ox = opts.dx || 0, oy = opts.dy || 0, content = !opts.noContent;
  if (snapTo.guides && guidesVisible) for (const g of guides) (g.vertical ? xs : ys).push(g.px);
  if (!content) return { xs, ys };
  const n0x = xs.length, n0y = ys.length;
  if (snapTo.documentBounds) { xs.push(0, docW / 2, docW); ys.push(0, docH / 2, docH); }
  if (snapTo.slices && sliceOpts.show) for (const s of (typeof allSlices === 'function' ? userSlicesSafe() : [])) { xs.push(s.x, s.x + s.w); ys.push(s.y, s.y + s.h); }
  if (snapTo.grid && gridOpts.on) {
    const st = gridOpts.every / Math.max(1, gridOpts.sub);
    for (let x = 0; x <= docW; x += st) xs.push(x);
    for (let y = 0; y <= docH; y += st) ys.push(y);
  }
  if (snapTo.layers) {
    const st = paintStates();
    for (let i = 0; i < doc.layers.length; i++) {
      if (i === exceptIdx || layerDeletes.has(i) || st.hidden.has(i)) continue;
      const L = layerTree && layerTree.flat && layerTree.flat[i];
      if (L && L.groupType != null) continue;            
      const b = layerSelBBox(i);
      if (!b || !(b.w > 0 && b.h > 0)) continue;
      xs.push(b.x, b.x + b.w / 2, b.x + b.w);
      ys.push(b.y, b.y + b.h / 2, b.y + b.h);
    }
  }
  if (ox || oy) { for (let k = n0x; k < xs.length; k++) xs[k] += ox; for (let k = n0y; k < ys.length; k++) ys[k] += oy; }
  return { xs, ys };
}







export function snapHandlePointer(exceptIdx, handle0, start, pt, opts = {}){
  snapLines = [];
  if (!snapOn || !doc || opts.off) return pt;
  const thr = Math.max(dispThr(8), 0.5);
  const { xs, ys } = snapTargets(exceptIdx);
  const hx = handle0[0] + pt.x - start.x, hy = handle0[1] + pt.y - start.y;
  const near = (cands, v) => {
    let best = null;
    for (const c of cands) { const dd = c - v; if (Math.abs(dd) <= thr && (!best || Math.abs(dd) < Math.abs(best.dd))) best = { dd, px: c }; }
    return best;
  };
  let bx = opts.noX ? null : near(xs, hx), by = opts.noY ? null : near(ys, hy);
  if (opts.one && bx && by) { if (Math.abs(bx.dd) <= Math.abs(by.dd)) by = null; else bx = null; }
  if (bx) snapLines.push({ vertical: true, px: bx.px });
  if (by) snapLines.push({ vertical: false, px: by.px });
  return { x: pt.x + (bx ? bx.dd : 0), y: pt.y + (by ? by.dd : 0) };
}
export const quadBBoxExact = q => { const X = q.map(p => p[0]), Y = q.map(p => p[1]); const x = Math.min(...X), y = Math.min(...Y); return { x, y, w: Math.max(...X) - x, h: Math.max(...Y) - y }; };
export const quadAxisAligned = q => Math.abs(q[1][1] - q[0][1]) < 1e-6 && Math.abs(q[3][0] - q[0][0]) < 1e-6 && Math.abs(q[2][0] - q[1][0]) < 1e-6 && Math.abs(q[2][1] - q[3][1]) < 1e-6;

export function snapMoveDelta(idx, rect, dx, dy, opts = {}){
  snapLines = [];
  if (!snapOn || !doc) return { dx, dy };
  const thr = Math.max(dispThr(8), 0.5);
  const { xs, ys } = snapTargets(idx);
  const pick = (cands, edges, d) => {
    let best = null;
    for (const e of edges) for (const c of cands) {
      const delta = c - (e + d);
      if (Math.abs(delta) <= thr && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { delta, px: c };
    }
    return best;
  };
  if (!opts.skipX) {
    const bx = pick(xs, [rect.x, rect.x + rect.w / 2, rect.x + rect.w], dx);
    if (bx) { dx += bx.delta; snapLines.push({ vertical: true, px: bx.px }); }
  }
  if (!opts.skipY) {
    const by = pick(ys, [rect.y, rect.y + rect.h / 2, rect.y + rect.h], dy);
    if (by) { dy += by.delta; snapLines.push({ vertical: false, px: by.px }); }
  }
  return { dx, dy };
}

export function snapGuidePx(vertical, px){
  if (!snapOn || !doc) return px;
  const thr = Math.max(dispThr(8), 0.5);
  const { xs, ys } = snapTargets(-1);
  let best = null;
  for (const c of (vertical ? xs : ys)) {
    const d = c - px;
    if (Math.abs(d) <= thr && (!best || Math.abs(d) < Math.abs(best))) best = d;
  }
  return best == null ? px : px + best;
}



export function nudgeLayer(dx, dy){
  if (selLayer < 0 || layerDeletes.has(selLayer)) return;
  const targets = [...new Set([...batchTargets(selLayer), ...(LX ? LX.linkedOf(selLayer) : [])])].filter(i => i >= 0 && doc.layers[i] && !layerDeletes.has(i));
  const free = targets.filter(i => !moveLockWhy(i));
  if (!free.length) { sayLocked(moveLockWhy(selLayer)); return; }
  beginLayerEdit();                              
  const lock = docHistLock; set_docHistLock(true);
  try {
    for (const i of free) {
      if (isVectorOnlyLayer(i)) {                
        const v2 = getPropertyTransformValues(i);
        setShapePropertyTransform(i, { x: v2.x + dx, y: v2.y + dy });
        continue;
      }
      const l = doc.layers[i];


      const movable = (l.rgba && l.width > 0 && l.height > 0)
        || ((l.lazyRasterSource || l.lazyChannels || l.lazyImage) && l.width > 0 && l.height > 0)
        || textCrops[i];
      if (!movable) continue;
      const v = getTransformValues(i);
      setLayerPos(i, v.x + dx, v.y + dy);
    }
  } finally { set_docHistLock(lock); }
  actRecord('move', { dx, dy });
  drawGizmo();
}

export function nudgeDuplicate(dx, dy){
  if (selLayer < 0 || layerDeletes.has(selLayer)) return;
  

  const many = batchTargets(selLayer).filter(i => i >= 0 && doc.layers[i] && !layerDeletes.has(i) && !moveLockWhy(i)
    && !(layerOrderView().nodes[i] || {}).group && !(layerOrderView().nodes[i] || {}).divider);
  if (many.length > 1) {
    endLayerEdit();
    const active = selLayer, lock = docHistLock, copies = [];
    let activeCopy = -1;
    try {
      for (const i of many) {
        const cp = duplicateLayerUI(i, { defer: true });
        set_docHistLock(true);                      
        if (cp < 0) continue;
        copies.push(cp); if (i === active) activeCopy = cp;
      }
      for (const cp of copies) {
        if (isVectorOnlyLayer(cp)) { const v2 = getPropertyTransformValues(cp); setShapePropertyTransform(cp, { x: v2.x + dx, y: v2.y + dy }); continue; }
        const v = getTransformValues(cp); setLayerPos(cp, v.x + dx, v.y + dy);
      }
    } finally { set_docHistLock(lock); }
    if (!copies.length) return;
    set_selLayer(activeCopy >= 0 ? activeCopy : copies[0]);
    selLayers.clear(); for (const cp of copies) selLayers.add(cp);
    dupKeepSel = copies.slice();
    set_layerEditInProgress(true);
    syncLayerRowSel(); drawGizmo();
    scheduleDupMaterialize();
    return;
  }
  endLayerEdit();
  const dup = duplicateLayerUI(selLayer, { defer: true });
  if (dup < 0) return;
  set_layerEditInProgress(true);                    
  const v = getTransformValues(dup);
  setLayerPos(dup, v.x + dx, v.y + dy);
  drawGizmo();
  scheduleDupMaterialize();
}



export function pointInQuadLocal(q, x, y){
  const tri = (A, B, C) => {
    const d = (B[1] - C[1]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[1] - C[1]);
    if (Math.abs(d) < 1e-12) return false;
    const l1 = ((B[1] - C[1]) * (x - C[0]) + (C[0] - B[0]) * (y - C[1])) / d;
    const l2 = ((C[1] - A[1]) * (x - C[0]) + (A[0] - C[0]) * (y - C[1])) / d;
    return l1 >= 0 && l2 >= 0 && l1 + l2 <= 1;
  };
  return tri(q[0], q[1], q[2]) || tri(q[0], q[2], q[3]);
}

function pointInShapePath(i, px, py){
  const sp = effPathSubpaths(i); const b = sp && pathBounds(sp);
  if (!b) return false;
  const dl = doc.layers[i], sw = vectorStrokeRenderParams(dl.vectorStroke, dl.vectorMask);
  const pad = sw ? sw.width : 0;
  if (px < b.x - pad || py < b.y - pad || px > b.x + b.w + pad || py > b.y + b.h + pad) return false;
  try {
    if (typeof Path2D === 'undefined') return true;
    const path = new Path2D();
    for (const s2 of sp) {
      const k = s2.knots; if (!k.length) continue;
      path.moveTo(k[0].anchor[0], k[0].anchor[1]);
      const n = s2.closed === false ? k.length - 1 : k.length;
      for (let j = 0; j < n; j++) { const a = k[j], c = k[(j + 1) % k.length]; path.bezierCurveTo(a.out[0], a.out[1], c.in[0], c.in[1], c.anchor[0], c.anchor[1]); }
      if (s2.closed !== false) path.closePath();
    }
    const cx = document.createElement('canvas').getContext('2d');
    if (cx.isPointInPath(path, px, py, 'evenodd')) return true;
    if (pad) { cx.lineWidth = pad * 2; return cx.isPointInStroke(path, px, py); }
    return false;
  } catch { return true; }
}

export function hitLayerAt(px, py, opts){
  if (!doc) return -1;
  const only = opts && opts.only != null ? opts.only : null;
  const st = paintStates();
  for (const i of displayOrder().slice().reverse()) {
    if (only != null && i !== only) continue;
    if (st.hidden.has(i)) continue;
    if (textRenders[i]) {                       
      const t = transformChanged(i), tc = textCrops[i];
      if (!t) { if (tc) { const b = tc.bounds; if (px >= b.left && px < b.right && py >= b.top && py < b.bottom) return i; } continue; }
      if (px >= t.x && px < t.x + t.w && py >= t.y && py < t.y + t.h) return i;
      continue;
    }
    const l = doc.layers[i];
    if (!l.rgba || l.width <= 0 || l.height <= 0) {
      
      if (isVectorOnlyLayer(i) && pointInShapePath(i, px, py)) return i;
      continue;
    }
    let sx, sy;
    const t = transformChanged(i);
    if (t && t.quad) {                          
      if (!QUADM) { if (!pointInQuadLocal(t.quad, px, py)) continue; return i; }
      const sp = QUADM.quadToSource(t.quad, l.width, l.height, px, py);
      if (!sp) continue;
      sx = Math.min(l.width - 1, Math.max(0, Math.round(t.flipX ? l.width - sp[0] : sp[0])));
      sy = Math.min(l.height - 1, Math.max(0, Math.round(t.flipY ? l.height - sp[1] : sp[1])));
    } else if (t) {                             
      const cx = t.x + t.w / 2, cy = t.y + t.h / 2;
      const a = -t.rot * Math.PI / 180, cos = Math.cos(a), sin = Math.sin(a);
      const dx = px - cx, dy = py - cy;
      let rx = dx * cos - dy * sin, ry = dx * sin + dy * cos;
      if (t.flipX) rx = -rx; if (t.flipY) ry = -ry;
      sx = Math.round(l.bounds.left + (rx / t.w + 0.5) * l.width);
      sy = Math.round(l.bounds.top + (ry / t.h + 0.5) * l.height);
    } else { sx = Math.round(px - l.bounds.left); sy = Math.round(py - l.bounds.top); }
    if (sx < 0 || sy < 0 || sx >= l.width || sy >= l.height) continue;
    if (l.rgba[(sy * l.width + sx) * 4 + 3] > 8) return i;
  }
  return -1;
}

export function loadImage(src){ return new Promise((res,rej)=>{ const im=new Image(); im.crossOrigin='anonymous'; im.onload=()=>res(im); im.onerror=rej; im.src=src; }); }





export const soRasterCache = {};
let filterInputBuffer = null, filterInputEntries = null;
const filterInputImages = new WeakMap();









export const soInside = {};




export function hasAnyEdits(){
  if (doc?.layers?.some(l => l && (l.lazyTileStore || l.lazyPixelOps?.length || l.lazyMaskEdits?.tiles?.size || l.lazyMaskEdits?.uniform != null))) return true;
  if (toolData && Object.values(toolData.dirty).some(Boolean)) return true;
  if (textSheetsForExport()) return true;             
  if (workPathDirty || savedPathsDirty) return true;  
  if (DOC_EXT.some(x => x.dirty && x.dirty())) return true;   
  if (globalLightDirty) return true;                  
  if (vpDirty) return true;                           
  if (docSizeBase && (docW !== docSizeBase.w || docH !== docSizeBase.h)) return true;
  if (Math.abs(docResolution - docResolutionBase) > 1e-6) return true;
  return !!(Object.keys(soEdits).length || Object.keys(soRepl).length || Object.keys(soBaked).length
    || Object.keys(layerEdits).length || Object.keys(layerTextEdits).length || Object.keys(textStyleEdits).length || Object.keys(textDescEdits).length || Object.keys(layerRenames).length
    || countLayerOps()
    || layerDeletes.size || layerReorder || layerDupes.length || Object.keys(layerTransforms).some(k => transformChanged(+k)));
}







function uniqueCopyName(base){
  const names = new Set((layerTree && layerTree.flat || []).map((l, i) => layerRenames[i] || (l && l.name)).filter(Boolean));
  if (!names.has(base)) return base;
  for (let k = 2; k < 1000; k++) if (!names.has(`${base} ${k}`)) return `${base} ${k}`;
  return base;
}
export function duplicateLayerUI(idx, opts = {}){
  if (!doc || idx < 0 || idx >= doc.layers.length || layerDeletes.has(idx) || li) return -1;
  const src = doc.layers[idx];
  dupBegin();
  pushDocHistory('复制图层');
  const N = doc.layers.length - layerDupes.length;         
  const baseName = layerRenames[idx] || layerTree.flat[idx]?.name || src.name || '图层';
  const name = LP && !LP.opts.addCopy ? baseName : uniqueCopyName(baseName + ' 拷贝');   
  const clone = { ...src, rgba: src.rgba ? src.rgba.slice() : null, bounds: { ...src.bounds } };
  

  const srcPP = pixelPaint[idx];
  if (!src.rgba && srcPP?.sparse?.tiles?.size) clone.dupSparseTiles = new Map(srcPP.sparse.tiles);
  else if (src.dupSparseTiles) clone.dupSparseTiles = new Map(src.dupSparseTiles);


  const tc = textRenders[idx] && textCrops[idx];
  if (tc && tc.rgba) {
    const b = tc.bounds;
    Object.assign(clone, { rgba: tc.rgba.slice(), bounds: { ...b }, width: b.right - b.left, height: b.bottom - b.top });
  }
  doc.layers.push(clone);
  const synthetic = doc.layers.length - 1;                 
  
  if (transformChanged(idx)) layerTransforms[synthetic] = JSON.parse(JSON.stringify(layerTransforms[idx]));
  layerDupes.push({ src: idx < N ? idx : layerDupes[idx - N].src, name });
  if (!layerReorder) set_layerReorder(doc.layers.slice(0, N).map((_, i) => i));
  const at = layerReorder.indexOf(idx);                    
  layerReorder.splice(at + 1, 0, synthetic);
  
  layerTree.flat[synthetic] = { ...layerTree.flat[idx], index: synthetic, name, isSmartObject: false, text: null };
  set_selLayer(synthetic);
  renderLayerPanel(); renderProps(); renderPreviewOnly(); updateUndoButtons();
  if (!opts.defer) scheduleDupMaterialize();
  return synthetic;
}







export let dupPending = null;                 
export function set_dupPending(v) { return (dupPending = v); }   
export let dupAuto = true;                    
export function set_dupAuto(v) { return (dupAuto = v); }   
export let dupTask = Promise.resolve();
function dupBegin(){
  if (!dupAuto || dupPending) return;
  try { dupPending = { prev: structuralBegin() }; } catch { dupPending = null; }
}
export let dupTimer = 0;
let dupKeepSel = null;                 
export function scheduleDupMaterialize(){
  if (!dupAuto || !dupPending) return dupTask;
  clearTimeout(dupTimer);
  dupTask = new Promise(res => { dupTimer = setTimeout(() => materializeDupes().then(res, res), 0); });
  return dupTask;
}

export function builtIndexOf(i){
  if (!layerReorder && !(layerTree && layerTree.flat)) return -1;   
  const baseOrder = layerReorder || layerTree.flat.map(l => l.index);
  return baseOrder.filter(k => !layerDeletes.has(k)).indexOf(i);
}
export async function materializeDupes(){
  const d = dupPending;
  if (!d || !doc || !origBuffer) { dupPending = null; return false; }
  if (li || tfState || moveDrag || cropState) { dupTimer = setTimeout(() => materializeDupes(), 120); return false; }   
  if (!layerDupes.length) { dupPending = null; return false; }
  dupPending = null;
  if (textOverlay) closeInlineText(true);




  const huge = docW * docH > 128e6;
  if (huge && layerDupes.every(d => {
    const src = doc.layers[d.src];
    return src && (src.lazyRasterSource || src.lazyTileStore || src.lazyPixelOps?.length);
  })) {
    refreshAll(false);
    return true;
  }
  const selAfter = builtIndexOf(selLayer);
  const keepAfter = dupKeepSel ? dupKeepSel.map(builtIndexOf).filter(k => k >= 0) : null;   
  dupKeepSel = null;
  setWaitCursor(true, '正在处理当前视图…');
  try {
    const built = await buildPsdBuffer({ fast: true });
    const undoTop = docHistory.undo.length;
    await initDocument(built.buf, docName, { nested: docStack.length > 0 });
    selLayers.clear();
    set_selLayer(Math.max(0, Math.min(selAfter >= 0 ? selAfter : doc.layers.length - 1, doc.layers.length - 1)));
    if (keepAfter && keepAfter.length > 1) for (const k of keepAfter) if (k < doc.layers.length) selLayers.add(k);
    refreshAll(false);
    structuralDone(d.prev, '复制图层');
    void undoTop;
    return true;
  } catch (e) {
    $('#err').textContent = '复制的图层没能落成完整图层（先按像素副本保留）：' + humanEditError(e && e.message || e);
    return false;
  } finally { setWaitCursor(false); }
}







export function duplicateLayerBlockUI(idx){
  if (!doc || li || idx < 0 || idx >= doc.layers.length || layerDeletes.has(idx)) return -1;
  const node = layerOrderView().nodes[idx];
  if (!node || node.divider) return -1;
  if (!node.group) return duplicateLayerUI(idx);                 
  const ids = (node.block && node.block.ids) || [idx];           
  if (ids.length < 2) return -1;
  
  for (const k of ids) if (!doc.layers[k] || !(layerTree.flat && layerTree.flat[k])) return -1;
  const N = doc.layers.length - layerDupes.length;               
  const nmOf = k => layerRenames[k] || ((layerTree.flat[k] || {}).name) || ('图层 ' + k);
  const headerName = uniqueCopyName(nmOf(idx) + ' 拷贝');
  dupBegin();
  pushDocHistory('复制图层');
  if (!layerReorder) set_layerReorder(doc.layers.slice(0, N).map((_, i) => i));
  const synth = [];
  for (const k of ids) {
    const src = doc.layers[k];
    const nm = k === idx ? headerName : nmOf(k);
    doc.layers.push({ ...src, rgba: src.rgba ? src.rgba.slice() : null, bounds: src.bounds ? { ...src.bounds } : src.bounds });
    const s = doc.layers.length - 1;
    layerDupes.push({ src: k, name: nm });
    layerTree.flat[s] = { ...layerTree.flat[k], index: s, name: nm, isSmartObject: false, text: null };
    synth.push(s);
  }
  const at = layerReorder.indexOf(idx);                          
  layerReorder.splice(at + 1, 0, ...synth);                      
  selLayers.clear();
  set_selLayer(synth[synth.length - 1]);                            
  renderLayerPanel(); renderProps(); renderPreviewOnly(); updateUndoButtons();
  const msg = `已复制「${nmOf(idx)}」（整组 ${ids.length - 2} 个图层）。`;
  $('#notice').textContent = msg; shell.status(msg);
  scheduleDupMaterialize();
  return selLayer;
}


addEventListener('beforeunload', e => { if (DOCS.isDirty()) { e.preventDefault(); e.returnValue = ''; } });















export function refreshAll(fit){
  $('#err').textContent = '';
  $('#docName').textContent = breadcrumb();
  $('#emptyHint').hidden = !!doc;
  $('#stage').hidden = !doc;
  buildTabs();
  renderLayerPanel();
  if (doc) renderPreviewOnly();
  try { syncArtboardPad(); } catch {  }
  if (fit) fitStage(true);
  updateUndoButtons();
}
function breadcrumb(){
  const parts = docStack.map(d => d.state.docLabel);
  parts.push(docLabel);
  return parts.join('  ›  ');
}











export function effectiveLayerMaskForBake(idx){
  const dl = doc.layers[idx], m = dl && dl.mask;
  if (!m) return null;
  const struct = maskStructOp(idx);
  if (struct && struct.op === 'deleteLayerMask') {
    
    const which = struct.which || 'user';
    const hasUser = !!(dl.planes && dl.planes[-2] !== undefined), hasReal = !!(dl.planes && dl.planes[-3] !== undefined);
    const removed = which === 'all' ? true : which === 'real' ? !hasUser : !(hasReal && hasUser);
    if (removed) return null;
  }
  const mp = maskPaint[idx];
  const fromMp = !!(mp && mp.mode === 'existing' && isU8(mp.gray));
  const gray = fromMp ? mp.gray : m.gray;
  if (!isU8(gray)) return null;
  const flag = f => { const v = opField(idx, 'setMaskProps', f); return v !== undefined ? v : !!m[f]; };
  if (flag('disabled')) return null;
  const num = (f, dflt) => { const v = opField(idx, 'setMaskProps', f); return v !== undefined ? v : (m[f] != null ? m[f] : dflt); };
  return { gray, width: fromMp ? mp.w : m.width, height: fromMp ? mp.h : m.height,
           top: fromMp ? mp.top : m.top, left: fromMp ? mp.left : m.left,
           relative: !!m.relative, invert: flag('invert'),
           defaultColor: m.defaultColor != null ? m.defaultColor : 255,
           density: num('density', 255) };
}



export function multiplyBakeMask(rgba, bounds, mk, origTop, origLeft){
  multiplyLayerMask(rgba, bounds.right - bounds.left, bounds.bottom - bounds.top, bounds.left, bounds.top, mk, origTop, origLeft);
}

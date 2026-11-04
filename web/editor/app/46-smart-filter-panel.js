




import './45-path-tools.js';   
import { DOCS } from '../documents.js';




import { preferences as PREF } from '../preferences.js';
import { shell } from '../shell.js';




import { $ } from './01-boot.js';
import {
  DOC_MODE_NAMES, PIXEL_GRID_MIN_ZOOM, artboardGuidesOn, doc, docH, docName, docW, gridOpts, guideDrag, guides,
  guidesVisible, hexAlpha, layerDeletes, layerEdgesOn, layerRenames, layerTree, li, maskEdit, maskPaint,
  origBuffer, pixelGridOn, set_guideDrag, set_textDrag, smartGuidesOn, textDrag, textOverlay, viewFlip, viewPar,
  viewParCorrect,
} from './02-doc-state.js';
import { ACTP } from './03-history.js';
import { padL, padT, viewH, viewHold, viewW, zoom } from './04-view-chrome.js';
import { guideHit, rasterKindOf, rasterizeLayerUI, viewport } from './05-layer-lock-guides.js';
import { beginZoomGesture, layerSelBBox, spaceDown, tfFrame } from './06-view-zoom-move.js';
import { beginMoveDrag, drawHoverBounds } from './07-nav-histogram.js';
import { textDragRect, textToolDown } from './09-text-tool.js';
import { beginCrop, beginCropDrag, cropState, drawCropGizmo, drawTransformHandles } from './10-crop.js';
import { gradOpts } from './11-paint-common.js';
import { qmask } from './13-quickmask-apply-image.js';
import {
  adjEye, adjEyeSampleAt, beginGradDrag, bucketFill, drawEyeRing, drawGradGizmo, eyedropAt, eyedropDown,
  liveGradHit,
} from './15-gradient-bucket-eyedropper.js';
import { beginLiveRadius, beginShapeDrag, drawLiveRadiusGizmo, drawWorkPath, penDown } from './17-shape-pen.js';
import {
  curvatureDown, drawFreePenGizmo, drawMagPenGizmo, drawPenGizmo, drawShapeGizmo, freePenDown,
} from './18-pen-extra.js';
import { drawTfFloat, tfCurValues, tfRefPoint, tfState } from './19-free-transform.js';
import { snapLines } from './20-snap-smart-object.js';
import { selLayer } from './23-layers-panel.js';
import { getTransformValues } from './28-layer-props-transform.js';
import { gizmoTx } from './29-scrubby-live.js';
import { ensureGizmoCanvas, gizmoCanvas } from './30-render.js';
import {
  AUX_TOOLS, PAINT_TOOLS, SEL_TOOLS, TEXT_TOOLS, addColorSampler, auxDown, closeMaskEdit, docTool, drawAuxTools,
  handActive, loadMixerBrush, moveOpts, setDocTool, stageLocal, viewAngle, zoomOutMode,
} from './31-selection-brush.js';
import {
  cursorKickEl, dispPx, doWand, drawAnts, drawBrushCursor, drawQuickMaskOverlay, drawSelBrushOverlay,
  drawSelDragPreview, effSelMode, selBrushDown, syncGizmoCursor, syncPointerModifiers,
} from './32-cursors-select-options.js';
import {
  closeMagLasso, drawObjFinder, drawObjSelGizmo, magLasso, magLassoDown, objSelDown, polyLasso, polyLassoDown,
  quickSelDown,
} from './33-lasso-quick-select.js';
import { drawPCropGizmo, drawSliceGizmo, pcropDown, sliceDown, sliceSelectDown } from './34-perspective-crop-slice.js';
import {
  abGizmoOn, abHandleAt, abHoverCur, abPlusAt, abSel, abState, abTitleHit, artboardDown, docArtboards,
  set_abHoverCur, set_abSel,
} from './35-artboard.js';
import { drawArtboardGizmo, drawFrameGizmo, frameDown } from './36-clipboard-frame.js';
import {
  BRUSHOP_SAMPLES, BRUSHOP_TOOLS, beginBrushOpStroke, beginSelDrag, brushOpSample, drawBrushOpGizmo,
  drawLassoGizmo, magicEraseAt, syncBrushOpBar,
} from './37-local-pixel-tools.js';
import {
  ALT_EYEDROP, beginStroke, brushTarget, lastPaintPt, scheduleStrokeRepaint, strokeLineTo,
} from './38-brush-engine.js';
import {
  adjBrushDown, beginEraserStroke, beginPencilStroke, drawPaintExtras, installBrushGestures, paintPressure,
  startPaintGesture,
} from './39-brush-options.js';
import { drawSmView, syncBrushBarFor, syncBrushPanel } from './40-options-bar-wiring.js';
import { PATH_EDIT_TOOLS, drawPathGizmo, pathToolDown } from './45-path-tools.js';
import { closeInlineText } from './47-canvas-context-menu.js';
import { beginTextBoxDrag, drawTextBoxGizmo, textBoxHandleAt } from './48-info-export.js';
import { colorRangePick, colorRangeState } from './51-image-select-menu.js';
import { RETOUCH_TOOLS, drawCloneOverlay } from './53-retouch-clone-pattern.js';
import { drawRetouchGizmo, retouchDown } from './54-gestures-hints.js';
import { drawTextPathGizmo, drawTextRichCaret } from './57-layer-style-text-path.js';


















let docTabKey = null;
export function syncDocTab(){
  if (!doc || !docW) {
    if (docTabKey === '') return;
    docTabKey = ''; shell.setDocTab(null); return;
  }
  const L = layerTree && layerTree.flat && layerTree.flat[selLayer];
  const modeName = DOC_MODE_NAMES[doc.mode] || ('mode ' + doc.mode);
  const name = docName;
  const layerName = L ? (layerRenames[selLayer] || L.name) : '';
  const dirty = DOCS.isDirty();
  const key = [DOCS.activeUid(), name, zoom, layerName, modeName, doc.depth, dirty ? 1 : 0].join('\u0001');
  if (key === docTabKey) return;
  docTabKey = key;
  shell.setDocTab({ name: name || '未命名', zoom, layer: layerName, mode: modeName, depth: doc.depth, dirty });
  DOCS.refreshTabs();
}
export function syncDocStats(){
  syncDocTab();
  const el = $('#docStats'); if (!el) return;
  if (!doc || !docW) { if (el.textContent !== '') el.textContent = ''; return; }
  const modeName = DOC_MODE_NAMES[doc.mode] || ('mode ' + doc.mode);
  let s = `${docW} × ${docH} 像素 · ${modeName}/${doc.depth}位`;
  const L = layerTree && layerTree.flat && layerTree.flat[selLayer];
  if (L && !layerDeletes.has(selLayer)) {
    const t = doc.layers[selLayer]?.frame?.rect || getTransformValues(selLayer);
    const nm = layerRenames[selLayer] || L.name || ('图层 ' + selLayer);
    s += ` ｜ 「${nm}」 ${Math.round(t.w)} × ${Math.round(t.h)} @ ${Math.round(t.x)},${Math.round(t.y)}`;
  }


  if (el.textContent !== s) el.textContent = s;
  const ds = $('#docSize');
  if (ds) {
    const sizeText = `文档:${fmtBytes(docW * docH * (doc.mode === 4 ? 4 : 3) * (doc.depth / 8))}/${fmtBytes(origBuffer ? origBuffer.byteLength : 0)}`;
    if (ds.textContent !== sizeText) ds.textContent = sizeText;
  }
}
export const fmtBytes = n => n >= 1048576 ? (n / 1048576).toFixed(2) + 'M' : n >= 1024 ? (n / 1024).toFixed(1) + 'K' : n + 'B';

export function drawGizmo(){
  if (viewHold && viewHold.freeze) return;
  const g = gizmoCanvas(); ensureGizmoCanvas(g); 
  const ctx = g.getContext('2d');
  
  if (ctx.setTransform) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, g.width, g.height); ctx.setTransform(gizmoTx.sx, 0, 0, gizmoTx.sy, gizmoTx.tx, gizmoTx.ty); }
  else ctx.clearRect(-padL(), -padT(), viewW(), viewH());
  syncDocStats();                              
  if (!doc || !docW) return;
  
  if (guidesVisible) {
    
    const G = PREF.get('guides') || {};
    const dash = st => st === 'dashed' ? [dispPx(5), dispPx(4)] : [];
    const abRect = new Map(docArtboards().map(a => [a.index, a.rect]));
    ctx.save();
    ctx.lineWidth = dispPx(1);
    for (const ab of [false, true]) {
      if (ab && !artboardGuidesOn) continue;
      ctx.strokeStyle = ab ? (G.artboardColor || '#6fa8ff') : (G.canvasColor || '#4affff');
      ctx.setLineDash(dash(ab ? G.artboardStyle : G.canvasStyle));
      ctx.beginPath();
      for (const gd of guides) {
        if ((gd.ab != null) !== ab) continue;
        const r = ab ? abRect.get(gd.ab) : null;
        if (ab && !r) continue;
        const x0 = r ? r.x : 0, y0 = r ? r.y : 0, x1 = r ? r.x + r.w : docW, y1 = r ? r.y + r.h : docH;
        if (gd.vertical) { ctx.moveTo(gd.px, y0); ctx.lineTo(gd.px, y1); }
        else { ctx.moveTo(x0, gd.px); ctx.lineTo(x1, gd.px); }
      }
      if (guideDrag && !ab) {
        if (guideDrag.axis === 'v') { ctx.moveTo(guideDrag.px, 0); ctx.lineTo(guideDrag.px, docH); }
        else { ctx.moveTo(0, guideDrag.px); ctx.lineTo(docW, guideDrag.px); }
      }
      ctx.stroke();
    }
    ctx.restore();
  }
  if (pixelGridOn && zoom >= PIXEL_GRID_MIN_ZOOM && docW && docH) {
    
    const vp = $('#viewport'), st = $('#stage');
    let x0 = 0, y0 = 0, x1 = docW, y1 = docH;
    if (vp && st) {
      const v = vp.getBoundingClientRect(), r = st.getBoundingClientRect();
      if (r.width > 0) {
        x0 = Math.max(0, Math.floor((v.left - r.left) / r.width * viewW() - padL()) - 1);
        x1 = Math.min(docW, Math.ceil((v.right - r.left) / r.width * viewW() - padL()) + 1);
        y0 = Math.max(0, Math.floor((v.top - r.top) / r.height * viewH() - padT()) - 1);
        y1 = Math.min(docH, Math.ceil((v.bottom - r.top) / r.height * viewH() - padT()) + 1);
      }
    }
    


    ctx.save();
    if (ctx.setTransform) ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(128,128,128,.45)';
    ctx.beginPath();
    const { sx: gs, tx: gtx, ty: gty } = gizmoTx;
    const Y0 = gty + y0 * gs, Y1 = gty + y1 * gs, X0 = gtx + x0 * gs, X1 = gtx + x1 * gs;
    for (let x = x0; x <= x1; x++) { const X = Math.ceil(gtx + x * gs - 0.5) + 0.5; ctx.moveTo(X, Y0); ctx.lineTo(X, Y1); }
    for (let y = y0; y <= y1; y++) { const Y = Math.ceil(gty + y * gs - 0.5) + 0.5; ctx.moveTo(X0, Y); ctx.lineTo(X1, Y); }
    ctx.stroke();
    ctx.restore();
  }
  if (qmask && qmask.cv) { ctx.save(); ctx.drawImage(qmask.cv, 0, 0); ctx.restore(); }   
  if (gridOpts.on && docW && docH) {             
    const st = gridOpts.every / Math.max(1, gridOpts.sub);
    ctx.save(); ctx.lineWidth = dispPx(1);
    
    const gs = PREF.get('guides.gridStyle') || 'lines';
    if (gs === 'dashed') ctx.setLineDash([dispPx(4), dispPx(4)]);
    if (gs === 'dots') { ctx.setLineDash([dispPx(1), dispPx(3)]); }
    for (const major of [false, true]) {
      ctx.strokeStyle = major ? gridOpts.color : hexAlpha(PREF.get('guides.gridColor'), 0.35);
      ctx.beginPath();
      for (let k = 0, x = 0; x <= docW; k++, x = k * st) { if ((k % gridOpts.sub === 0) !== major) continue; ctx.moveTo(x, 0); ctx.lineTo(x, docH); }
      for (let k = 0, y = 0; y <= docH; k++, y = k * st) { if ((k % gridOpts.sub === 0) !== major) continue; ctx.moveTo(0, y); ctx.lineTo(docW, y); }
      ctx.stroke();
    }
    ctx.restore();
  }
  if (layerEdgesOn && doc && !li && selLayer >= 0) {   
    const b = layerSelBBox(selLayer);
    if (b && b.w > 0 && b.h > 0) { ctx.save(); ctx.lineWidth = dispPx(1); ctx.strokeStyle = '#1e90ff'; ctx.strokeRect(b.x, b.y, b.w, b.h); ctx.restore(); }
  }
  drawHoverBounds(ctx);                          
  if (snapLines.length && smartGuidesOn) {        
    ctx.save();
    ctx.lineWidth = dispPx(1);
    ctx.strokeStyle = PREF.get('guides.smartColor') || 'rgba(255,0,170,.95)';
    ctx.beginPath();
    for (const ln of snapLines) {
      if (ln.vertical) { ctx.moveTo(ln.px, 0); ctx.lineTo(ln.px, docH); }
      else { ctx.moveTo(0, ln.px); ctx.lineTo(docW, ln.px); }
    }
    ctx.stroke();
    ctx.restore();
  }
  drawSmView(ctx);                              
  drawSelBrushOverlay(ctx);                     
  drawQuickMaskOverlay(ctx);
  drawObjFinder(ctx);                           
  if (!qmask) drawAnts(ctx);
  drawSelDragPreview(ctx);
  if (textOverlay) drawTextBoxGizmo(ctx);       
  if (textOverlay) drawTextRichCaret(ctx);      
  if (textDrag) {                               
    const r = textDragRect(textDrag);
    ctx.save(); ctx.lineWidth = dispPx(1); ctx.setLineDash([dispPx(4), dispPx(3)]); ctx.strokeStyle = 'rgba(0,0,0,.85)';
    ctx.strokeRect(r.x, r.y, r.w, r.h); ctx.lineDashOffset = dispPx(4); ctx.strokeStyle = 'rgba(255,255,255,.9)'; ctx.strokeRect(r.x, r.y, r.w, r.h); ctx.restore();
  }
  if (!li){                                     
    if (cropState) { drawCropGizmo(ctx); return; }
    drawAuxTools(ctx);
    drawPathGizmo(ctx);                         
    drawCloneOverlay(ctx);                      
    drawPaintExtras(ctx);                       
    drawBrushCursor(ctx);                       
    drawGradGizmo(ctx);                         
    drawShapeGizmo(ctx);                        
    drawLiveRadiusGizmo(ctx);                   
    drawPenGizmo(ctx);                          
    drawFreePenGizmo(ctx);                      
    drawMagPenGizmo(ctx);                       
    drawRetouchGizmo(ctx);                      
    drawWorkPath(ctx);                          
    drawTextPathGizmo(ctx);                     
  drawLassoGizmo(ctx);                        
  drawObjSelGizmo(ctx);                       
  drawPCropGizmo(ctx);                        
  drawSliceGizmo(ctx);                        
  drawArtboardGizmo(ctx);                     
  drawFrameGizmo(ctx);                        
  drawEyeRing(ctx);                           
  drawBrushOpGizmo(ctx);                      
    if (tfState && tfState.sel) drawTfFloat(ctx);   
    if (selLayer >= 0 && doc.layers[selLayer] && !layerDeletes.has(selLayer) && ((docTool === 'move' && moveOpts.showTf) || tfState)) {
      const t = tfState ? tfCurValues() : getTransformValues(selLayer);
      if (t.w > 0 && t.h > 0) {
        


        const f = tfFrame(t);
        ctx.save();
        ctx.beginPath(); f.corners.forEach((c, k) => k ? ctx.lineTo(c[0], c[1]) : ctx.moveTo(c[0], c[1])); ctx.closePath();
        ctx.lineWidth = dispPx(1); ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.stroke();
        drawTransformHandles(ctx, f.corners);
        if (tfState && tfState.refShown) {           
          const r = tfRefPoint(), rs = dispThr(5);
          ctx.beginPath(); ctx.arc(r[0], r[1], rs, 0, 7);
          ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.lineWidth = dispPx(1.2);
          ctx.fill(); ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(r[0] - rs, r[1]); ctx.lineTo(r[0] + rs, r[1]);
          ctx.moveTo(r[0], r[1] - rs); ctx.lineTo(r[0], r[1] + rs);
          ctx.strokeStyle = 'rgba(0,0,0,.8)'; ctx.stroke();
        }
        ctx.restore();
      }
    }
    return;
  }
}

export const gizmo = $('#gizmo');
installBrushGestures();                      
export function toDoc(ev){
  if (viewAngle || viewFlip || (viewParCorrect && viewPar !== 1)) { const p=stageLocal(ev.clientX,ev.clientY); return {x:p.x/zoom-padL(),y:p.y/zoom-padT()}; }
  const r = gizmo.getBoundingClientRect();
  
  return { x:(ev.clientX-r.left)/r.width*viewW() - padL(), y:(ev.clientY-r.top)/r.height*viewH() - padT() };
}
export const dispThr = dispPx;   
export let guideHoverOn = false; 
export function set_guideHoverOn(v) { return (guideHoverOn = v); }   
export let tfHoverOn = false;    
export function set_tfHoverOn(v) { return (tfHoverOn = v); }   


const TEMP_MOVE_TOOLS = t => (SEL_TOOLS.has(t) && t !== 'objectSelect' && t !== 'quickSelect') || PAINT_TOOLS.has(t)
  || ['gradient', 'bucket', 'eyedropper', 'colorSampler', 'text', 'textVertical', 'spotHeal', 'healBrush', 'patch', 'redEye', 'magicEraser', 'sponge'].includes(t);
export function canvasPointerDown(ev, pt){
  

  if (colorRangeState) { colorRangePick(pt); return; }
  

  if (textOverlay) {
    const hh = TEXT_TOOLS.has(docTool) && textBoxHandleAt(pt);   
    if (hh) { beginTextBoxDrag(ev, pt, hh); return; }
    closeInlineText(true); return;
  }
  

  if (!li && doc && guidesVisible && guides.length && (docTool === 'move' || ev.metaKey || ev.ctrlKey)) {
    const gi = guideHit(pt);
    if (gi >= 0) {
      set_guideDrag({ axis: guides[gi].vertical ? 'v' : 'h', px: guides[gi].px, index: gi, moved: false, onCanvas: true });
      try { gizmo.setPointerCapture(ev.pointerId); } catch {}
      drawGizmo();
      return;
    }
  }
  if (tfState) { beginMoveDrag(ev, pt); return; }   
  if (!cropState && !li && doc && docTool === 'crop' && !spaceDown) beginCrop();   
  if (cropState) { beginCropDrag(ev, pt); return; }
  
  if (adjEye.active && !li && doc) { adjEyeSampleAt(pt); return; }
  

  
  if (!li && doc && polyLasso) { polyLassoDown(ev, pt); try { gizmo.setPointerCapture(ev.pointerId); } catch {} return; }
  if (!li && doc && magLasso && (ev.metaKey || ev.ctrlKey)) { closeMagLasso(); return; }
  if (!li && doc && (ev.metaKey || ev.ctrlKey) && TEMP_MOVE_TOOLS(docTool)) {
    const ev2 = new Proxy(ev, { get: (t, k) => (k === 'metaKey' || k === 'ctrlKey') ? false : (typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
    beginMoveDrag(ev2, pt); try { gizmo.setPointerCapture(ev.pointerId); } catch {}
    return;
  }
  if(!li && doc){                              
    
    if ((docTool === 'shape' || docTool === 'pathSelect' || docTool === 'move') && !ev.shiftKey && beginLiveRadius(ev, pt)) return;
    

    
    const altOnStop = docTool === 'gradient' && gradOpts.mode === 'gradient' && (liveGradHit(pt) || {}).kind === 'stop';
    if (ev.altKey && ALT_EYEDROP.has(docTool) && !altOnStop) { eyedropAt(pt, false); return; }
    if (docTool === 'zoom') {
      
      beginZoomGesture(ev, zoomOutMode !== !!ev.altKey);
      return;
    }
    if (docTool === 'lassoPoly') { polyLassoDown(ev, pt); try { gizmo.setPointerCapture(ev.pointerId); } catch {} return; }
    if (docTool === 'lassoMagnetic') { magLassoDown(ev, pt); try { gizmo.setPointerCapture(ev.pointerId); } catch {} return; }
    if (docTool === 'frame') { frameDown(ev, pt); try { gizmo.setPointerCapture(ev.pointerId); } catch {} return; }
    if (docTool === 'artboard' || (docTool === 'move' && !ev.altKey && (abTitleHit(pt) >= 0 || (abGizmoOn() && (abPlusAt(pt) || abHandleAt(pt)))))) {
      
      if (docTool !== 'artboard') { const keep = abGizmoOn() ? abSel : -1; try { setDocTool('artboard'); } catch {} if (keep >= 0 && abSel < 0) set_abSel(keep); }
      artboardDown(ev, pt); try { gizmo.setPointerCapture(ev.pointerId); } catch {} try { syncGizmoCursor(); } catch {} return;
    }
    if (docTool === 'slice' || docTool === 'sliceSelect') {
      
      const selT = (docTool === 'sliceSelect') !== !!(ev.metaKey || ev.ctrlKey);
      if (selT) sliceSelectDown(ev, pt); else sliceDown(ev, pt);
      try { gizmo.setPointerCapture(ev.pointerId); } catch {} return;
    }
    if (docTool === 'cropPerspective') { pcropDown(ev, pt); try { gizmo.setPointerCapture(ev.pointerId); } catch {} return; }
    if (docTool === 'quickSelect') { quickSelDown(ev, pt); try { gizmo.setPointerCapture(ev.pointerId); } catch {} return; }
    if (docTool === 'selectionBrush') { selBrushDown(ev, pt); try { gizmo.setPointerCapture(ev.pointerId); } catch {} return; }
    if (docTool === 'objectSelect') { objSelDown(ev, pt); try { gizmo.setPointerCapture(ev.pointerId); } catch {} return; }
    if (SEL_TOOLS.has(docTool)) {
      if (docTool === 'wand') { doWand(pt, effSelMode(ev)); return; }
      beginSelDrag(ev, pt); return;
    }
    if (docTool === 'mixerBrush' && ev.altKey) { loadMixerBrush(pt); syncBrushBarFor(docTool); return; }
    if (docTool === 'adjBrush') { adjBrushDown(ev, pt); return; }   
    if (PAINT_TOOLS.has(docTool)) {
      
      if (BRUSHOP_SAMPLES.has(docTool) && (ev.altKey || ev.metaKey || ev.ctrlKey)) { brushOpSample(pt); return; }
      


      const paintingRealMask = brushTarget() === 'mask'
        && !!(doc.layers[selLayer] && (doc.layers[selLayer].mask || maskPaint[selLayer]));
      if (!paintingRealMask && rasterKindOf(selLayer)) {
        rasterizeLayerUI(selLayer).then(okd => { if (okd) syncBrushPanel(); });
        return;
      }
      

      if (BRUSHOP_SAMPLES.has(docTool) && (ev.altKey || ev.metaKey || ev.ctrlKey)) { brushOpSample(pt); return; }
      
      pt.p = paintPressure(ev);
      if (ev.shiftKey && lastPaintPt && lastPaintPt.idx === selLayer && lastPaintPt.target === brushTarget() && lastPaintPt.tool === docTool) {
        
        const S = strokeLineTo(pt, true);
        if (S) { try { gizmo.setPointerCapture(ev.pointerId); } catch {} startPaintGesture(S, ev, pt); }
        return;
      }
      const S = docTool === 'eraser' ? beginEraserStroke(pt, ev) : docTool === 'pencil' ? beginPencilStroke(pt) : BRUSHOP_TOOLS.has(docTool) ? beginBrushOpStroke(pt, ev) : beginStroke(pt, { tool: docTool });
      if (S && ACTP && ACTP.toolRecording && ACTP.toolRecording()) { S.recPts = [[Math.round(pt.x * 10) / 10, Math.round(pt.y * 10) / 10, pt.p !== undefined ? pt.p : 1]]; S.recTool = docTool; }   
      if (S) { try { gizmo.setPointerCapture(ev.pointerId); } catch {} startPaintGesture(S, ev, pt); scheduleStrokeRepaint(S); }
      else { syncBrushPanel(); syncBrushOpBar(); }
      return;
    }
    
    if (docTool === 'magicEraser') { magicEraseAt(pt, ev); return; }
    if (PATH_EDIT_TOOLS.has(docTool)) { pathToolDown(ev, pt); return; }
    if (docTool === 'gradient') { beginGradDrag(ev, pt); return; }
    if (docTool === 'bucket') { bucketFill(pt); return; }
    if (docTool === 'eyedropper') {
      
      if (ev.shiftKey && !ev.altKey) { addColorSampler(pt); return; }
      eyedropDown(ev, pt); return;
    }
    if (docTool === 'shape') { beginShapeDrag(ev, pt); return; }
    if (docTool === 'pen') { penDown(ev, pt); return; }
    if (RETOUCH_TOOLS.has(docTool)) { retouchDown(ev, pt); return; }
    if (docTool === 'penFree') { freePenDown(ev, pt); return; }
    if (docTool === 'penCurvature') { curvatureDown(ev, pt); return; }
    if (AUX_TOOLS.has(docTool)) { auxDown(ev, pt); return; }
    if (docTool === 'textMask' || docTool === 'textMaskVertical') {
      
      if (maskEdit) { closeMaskEdit(true); return; }
      set_textDrag({ start: { x: pt.x, y: pt.y }, cur: { x: pt.x, y: pt.y }, alt: !!ev.altKey, mask: { vertical: docTool === 'textMaskVertical', mode: effSelMode(ev) } });
      try { gizmo.setPointerCapture(ev.pointerId); } catch {}
      return;
    }
    if (TEXT_TOOLS.has(docTool)) { textToolDown(ev, pt); return; }
  }
  if(!li){                                     
    beginMoveDrag(ev, pt);
    return;
  }
}


viewport.addEventListener('pointerdown', ev => {
  if (ev.button !== 0 || li || !doc || docTool !== 'artboard' || spaceDown || handActive()) return;
  if (ev.target !== viewport && ev.target !== $('#stage')) return;
  syncPointerModifiers(ev);
  canvasPointerDown(ev, toDoc(ev));
});
gizmo.addEventListener('pointerenter', ev => { syncPointerModifiers(ev); });


gizmo.addEventListener('pointerleave', e => { if (cursorKickEl && e.relatedTarget === cursorKickEl) e.stopImmediatePropagation(); }, true);
gizmo.addEventListener('pointerleave', () => { if (abHoverCur && !abState) { set_abHoverCur(''); syncGizmoCursor(); } });
gizmo.addEventListener('pointerdown', ev=>{
  syncPointerModifiers(ev);
  if(spaceDown || handActive()) return;
  
  if (ev.button === 2 && !li && (SEL_TOOLS.has(docTool) || polyLasso || magLasso)) return;
  canvasPointerDown(ev, toDoc(ev));
});




gizmo.addEventListener('mousedown', ev => {
  if (!(textOverlay || (!li && doc && (docTool === 'text' || docTool === 'textVertical')))) return;
  
  const ae = document.activeElement;
  if (ae && ae !== (textOverlay && textOverlay.ta) && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName)) ae.blur();
  ev.preventDefault();
});

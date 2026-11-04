import './21-load-document.js';
import { proWarpNotice } from '../pro.js';
import { doc } from './02-doc-state.js';

export const DEFORM_LABEL = { perspectiveWarp: '透视变形', puppetWarp: '操控变形' };
export function deformRun(kind){ return proWarpNotice(kind); }
export function deformWhy(){ return '需要 Pro 版，请联系作者'; }

export function matchLayer(so){
  let best=-1, bestScore=1e18;
  doc.layers.forEach((l,idx)=>{
    if(!l.isSmartObject) return;
    const db = Math.abs(l.bounds.left-so.bounds.left)+Math.abs(l.bounds.top-so.bounds.top)+Math.abs(l.bounds.right-so.bounds.right)+Math.abs(l.bounds.bottom-so.bounds.bottom);
    const score = (l.name===so.layerName?0:1000) + db;
    if(score<bestScore){ bestScore=score; best=idx; }
  });
  return best;
}

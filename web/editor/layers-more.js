
















import { readLinkGroups } from '../../core/psd-links.js';
import { onDocumentCacheRelease } from './document-cache.js';



import { rasterizeVectorMask } from "../../core/app.js";







const SVG = {
  link: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18"><path fill="currentColor" d="M7.1 11.6 5.8 12.9a1.7 1.7 0 0 1-2.4-2.4l2.6-2.6a1.7 1.7 0 0 1 2.4 0l.8-.8a2.8 2.8 0 0 0-4-.1L2.6 9.7a2.8 2.8 0 0 0 4 4l1.3-1.3a3.9 3.9 0 0 1-.8-.8Zm8.3-7.3a2.8 2.8 0 0 0-4 0L10.1 5.6c.3.2.6.5.8.8l1.3-1.3a1.7 1.7 0 0 1 2.4 2.4l-2.6 2.6a1.7 1.7 0 0 1-2.4 0l-.8.8a2.8 2.8 0 0 0 4 .1l2.6-2.6a2.8 2.8 0 0 0 0-4.1Z"/><path fill="currentColor" d="m6.6 10.6 4-4 .8.8-4 4z"/></svg>',

};
function svgEl(key, size) {
  const s = document.createElement('span');
  s.className = 'lx-ico'; s.innerHTML = SVG[key];
  const v = s.firstChild; v.setAttribute('width', size); v.setAttribute('height', size);
  return s;
}


export function installLayersMore(ctx) {
  const { R, shell, $ } = ctx;
  const st = ctx.st;
  const err = m => { $('#err').textContent = m; };
  const note = m => { $('#notice').textContent = m; shell.status(m); };

  
  let linkCache = { buf: null, info: null };
  onDocumentCacheRelease(() => { linkCache = { buf: null, info: null }; });
  const links = () => {
    const s = st();
    if (linkCache.buf !== s.origBuffer) {
      let info = { byIndex: [], disabled: [] };
      try { if (s.origBuffer) info = readLinkGroups(s.origBuffer); } catch {  }
      linkCache = { buf: s.origBuffer, info };
    }
    return linkCache.info;
  };
  const gidOf = i => (links().byIndex[i] || 0);
  const linkOff = i => !!links().disabled[i];
  function linkedOf(i) {
    const s = st();
    if (i == null || i < 0 || !s.doc) return [];
    const g = gidOf(i);
    if (!g || linkOff(i)) return [];
    const L = links(), out = [];
    L.byIndex.forEach((v, j) => { if (j !== i && v === g && !L.disabled[j] && !s.layerDeletes.has(j)) out.push(j); });
    return out;
  }
  const targets = () => { const s = st(); return s.selLayers.size ? [...s.selLayers] : s.selLayer >= 0 ? [s.selLayer] : []; };
  const allLinked = t => t.length && t.every(i => gidOf(i)) && new Set(t.map(gidOf)).size === 1;
  async function linkUI() {
    const t = targets().filter(i => { const L = st().layerTree.flat[i]; return L && L.groupType !== 3; });
    if (!t.length) return false;
    const unlink = allLinked(t);
    if (!unlink && t.length < 2) { note('链接图层要先在图层面板里选中两个或更多图层（⌘ / Ctrl 点选）'); return false; }
    return ctx.structural(unlink ? '取消链接图层' : '链接图层', async (base, { map, applyEdits }) => {
      const idx = t.map(map).filter(i => i >= 0);
      const r = applyEdits(base, [{ op: 'setLinkGroups', indices: idx, link: !unlink }]);
      return { buf: r.buffer, sel: map(st().selLayer), sels: idx };
    });
  }
  async function toggleLinkDisabled(i) {
    const off = !linkOff(i);
    return ctx.structural(off ? '停用链接' : '启用链接', async (base, { map, applyEdits }) => {
      const r = applyEdits(base, [{ op: 'setLinkGroups', indices: [map(i)], link: true, disable: off }]);
      return { buf: r.buffer, sel: map(i) };
    });
  }
  R('layer.link', () => { linkUI(); }, () => ctx.inPreview() && (targets().length >= 2 || (targets().length === 1 && !!gidOf(targets()[0]))),
    { why: () => '先选中两个或更多图层（⌘ / Ctrl 点选）' });
  const selectLinkedUI = () => {
    const s = st(), i = s.selLayer, ls = linkedOf(i);
    if (!ls.length) return;
    ctx.setSel(i, [i, ...ls]);
    note(`选中了 ${ls.length + 1} 个链接图层`);
  };
  const selectLinkedEnabled = () => ctx.inPreview() && linkedOf(st().selLayer).length > 0;
  R('layer.selectLinked', selectLinkedUI, selectLinkedEnabled, { why: () => '选中的图层没有链接到别的图层' });
  R('select.selectLinkedLayers', selectLinkedUI, selectLinkedEnabled, { why: () => '选中的图层没有链接到别的图层' });

  
  let isolate = null;                 
  let isolateBuf = null;
  function rowHidden(idx, view) {
    if (!isolate) return false;
    if ((isolateBuf?.deref() || null) !== (st().origBuffer || null)) { isolate = null; return false; }   
    if (isolate.has(idx)) return false;
    
    let p = view.nodes[idx] && view.nodes[idx].parent;
    while (p != null) { if (isolate.has(p)) return false; p = view.nodes[p] && view.nodes[p].parent; }
    for (const k of isolate) { let q = view.nodes[k] && view.nodes[k].parent; while (q != null) { if (q === idx) return false; q = view.nodes[q] && view.nodes[q].parent; } }
    return true;
  }
  R('select.isolateLayers', () => {
    if (isolate) { isolate = null; ctx.ui.renderLayerPanel(); note('已退出图层隔离'); return; }
    const t = targets(); if (!t.length) return;
    isolate = new Set(t); isolateBuf = st().origBuffer ? new WeakRef(st().origBuffer) : null;
    ctx.ui.renderLayerPanel();
    note(`隔离图层：面板只显示选中的 ${t.length} 个图层（再点一次「隔离图层」退出）`);
  }, () => ctx.inPreview() && (!!isolate || targets().length > 0), { checked: () => !!isolate });
  R('select.deIsolateLayers', () => {
    if (!isolate) return;
    isolate = null; ctx.ui.renderLayerPanel(); note('已退出图层隔离');
  }, () => ctx.inPreview() && !!isolate, { why: () => '当前没有处于隔离状态的图层' });

  
  R('layer.rasterize.vectorMask', async () => {
    const s = st(), i = s.selLayer, L = s.layerTree.flat[i], dl = s.doc.layers[i];
    if (!L || !L.vectorMask || !dl.vectorMask) return;
    if (ctx.isShapeLayer(i)) { note('形状图层的矢量蒙版就是它的形状：请用「栅格化 › 形状」'); return; }
    const W = s.docW, H = s.docH;
    let vm;
    try { vm = rasterizeVectorMask(dl.vectorMask, W, H); } catch (e) { err('矢量蒙版栅格化失败：' + (e && e.message || e)); return; }
    
    const gray = new Uint8Array(W * H);
    const m = dl.mask && dl.mask.gray ? dl.mask : null;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let v = vm[y * W + x];
      if (m) {
        const mx = x - m.left, my = y - m.top;
        const g = mx >= 0 && my >= 0 && mx < m.width && my < m.height ? m.gray[my * m.width + mx] : (m.defaultColor ?? 0);
        v = Math.round(v * g / 255);
      }
      gray[y * W + x] = v;
    }
    await ctx.structural('栅格化矢量蒙版', async (base, { map, applyEdits }) => {
      const b = map(i);
      const bounds = { top: 0, left: 0, bottom: H, right: W };
      const ops = [{ op: 'rasterizeLayer', index: b, keys: ['vmsk', 'vsms'] }];
      ops.push(m ? { op: 'replaceLayerMask', index: b, gray, bounds } : { op: 'addLayerMask', index: b, gray: { data: gray, width: W, height: H }, bounds });
      return { buf: applyEdits(base, ops).buffer, sel: b };
    });
  }, () => { const s = st(), L = ctx.inPreview() && s.layerTree && s.layerTree.flat[s.selLayer]; return !!(L && L.vectorMask && !ctx.isShapeLayer(s.selLayer)); },
  { why: () => '选中的图层没有矢量蒙版（形状图层请用「栅格化 › 形状」）' });

  
  function decorateRow(row, idx, l) {
    const g = gidOf(idx);
    if (g && l.groupType !== 3) {
      const off = linkOff(idx);
      const t = document.createElement('span');
      t.className = 'ltag icon-only lx-link' + (off ? ' off' : '');
      t.dataset.attr = 'link-badge';
      t.style.cssText = 'position:relative;color:var(--text,#ddd);' + (off ? 'opacity:.9;' : '');
      t.append(svgEl('link', 12));
      if (off) { const x = document.createElement('span'); x.textContent = '×'; x.style.cssText = 'position:absolute;right:-2px;top:-5px;color:#e34850;font-weight:700;font-size:12px'; t.append(x); }
      t.title = (off ? '链接已停用（红叉）' : `链接图层（第 ${g} 组，共 ${linkedOf(idx).length + 1} 层）`) + '\n⇧ 单击 = ' + (off ? '启用' : '停用') + '这一层的链接';
      t.onclick = ev => { if (ev.shiftKey) { ev.stopPropagation(); toggleLinkDisabled(idx); } };
      row.append(t);
    }
  }

  function dynLabel(k) {
    if (k === 'linkLayers') { const t = targets(); return t.length && allLinked(t) ? '取消链接图层' : '链接图层'; }
    return undefined;
  }
  
  return { linkedOf, rowHidden, decorateRow, dynLabel,
    get isolated() { return !!isolate; },
    test: { gidOf, linkOff, links },
  };
}
export default { installLayersMore };

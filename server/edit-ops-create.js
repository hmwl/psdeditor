import { applyEdits } from '../core/psd-edit.js';
import { toAB, toBuf, bad, parseDoc, pickLayer, parseColor } from './ops-util.js';
import { listArtboards } from './doc-render.js';
import { growCanvasToArtboards } from './doc-geometry.js';

function normRect(r, where) {
  if (!r || typeof r !== 'object') bad(`${where} 缺失：{ x, y, width, height } 或 { left, top, right, bottom }`, 'op');
  let left, top, right, bottom;
  if (r.width != null || r.w != null) { left = +r.x || 0; top = +r.y || 0; right = left + +(r.width ?? r.w); bottom = top + +(r.height ?? r.h); }
  else { left = +r.left; top = +r.top; right = +r.right; bottom = +r.bottom; }
  const out = { left: Math.round(left), top: Math.round(top), right: Math.round(right), bottom: Math.round(bottom) };
  if (!Object.values(out).every(Number.isFinite) || out.right <= out.left || out.bottom <= out.top) bad(`${where} 非法：宽高必须 > 0`, 'op');
  return out;
}

export async function createArtboardOp(buf, op) {
  let ab = toAB(buf);
  const doc = parseDoc(ab);
  const n = listArtboards(ab).length + 1;
  const name = typeof op.name === 'string' && op.name ? op.name : `画板 ${n}`;
  let rect = op.rect ? normRect(op.rect, 'createArtboard.rect') : null;
  const indices = Array.isArray(op.indices) ? op.indices.map((x, k) => pickLayer(doc, { index: x }, `createArtboard.indices[${k}]`)) : null;
  if (indices && indices.some(i => doc.layers[i].groupType === 3)) bad('createArtboard：分隔记录不能放进画板，请选图层或组头', 'op');
  if (!rect) {
    if (!indices || !indices.length) bad('createArtboard：没有 indices 时必须给 rect', 'op');
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of indices) { const b = doc.layers[i].bounds; if (b.right > b.left && b.bottom > b.top) { x0 = Math.min(x0, b.left); y0 = Math.min(y0, b.top); x1 = Math.max(x1, b.right); y1 = Math.max(y1, b.bottom); } }
    if (!(x1 > x0)) bad('createArtboard：选中的图层没有可见内容，定不出画板范围（请给 rect）', 'op');
    rect = { left: x0, top: y0, right: x1, bottom: y1 };
  }
  const bg = op.backgroundType ?? 1;
  const abOp = header => ({ op: 'setArtboard', index: header, rect, presetName: op.presetName || `自定 ${rect.right - rect.left}×${rect.bottom - rect.top}`,
    backgroundType: bg, ...(op.color != null ? { color: '#' + parseColor(op.color).map(v => v.toString(16).padStart(2, '0')).join('') } : {}) });
  let header;
  if (indices && indices.length) {
    const r1 = applyEdits(ab, [{ op: 'groupLayers', indices: [...indices].sort((a, b) => a - b), name }], { verify: false });
    header = (r1.results && r1.results[0] && r1.results[0].headerIndex) ?? Math.max(...indices) + 2;


    ab = applyEdits(r1.buffer, [abOp(header), { op: 'setLayerProps', index: header, blendKey: 'norm' }], { verify: false }).buffer;
  } else {
    const at = doc.layers.length;
    header = at + 1;
    ab = applyEdits(ab, [{ op: 'newGroup', at, name }, abOp(header), { op: 'setLayerProps', index: header, blendKey: 'norm' }], { verify: false }).buffer;
  }
  const warnings = [];
  let buffer = toBuf(ab), grown = null;
  
  if (op.autoSizeCanvas !== false) { const g = await growCanvasToArtboards(buffer); buffer = g.buffer; grown = g.grown; warnings.push(...g.warnings); }
  return {
    buffer, affected: [header], warnings, structural: true, pixels: !!grown, docChanged: !!grown,
    note: `新建画板「${name}」${rect.right - rect.left}×${rect.bottom - rect.top}${indices ? `（装入 ${indices.length} 个图层）` : ''}${grown ? `，画布撑大到 ${grown.width}×${grown.height}` : ''}`,
    meta: { header, name, rect, canvasGrown: grown },
  };
}

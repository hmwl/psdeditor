




















import { lintPsd } from '../core/psd-lint.js';
import { parsePsdDocument, serializePsdDocument } from '../core/psd-document.js';
import { parseTyShData, buildTyShFromText, buildBlock, encodeUnicode, normalizeIncrementalOp, incrementalFragmentSpecs, fragmentChecksum } from '../core/psd-parse.js';
import { BLEND_KEYS, encodePascalName } from '../core/psd-edit.js';
import { parseEngineData } from '../core/engine-data.js';
import { setEngineFont } from '../core/psd-text.js';

const toU8 = b => b instanceof ArrayBuffer ? new Uint8Array(b)
  : ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength)
  : (() => { throw new Error('需要 Buffer / Uint8Array / ArrayBuffer'); })();

export class EditOpError extends Error {
  constructor(message, code = 'edit-op') { super(message); this.name = 'EditOpError'; this.code = code; }
}
const bad = (m, code) => { throw new EditOpError(m, code); };

const MAX_INCREMENTAL_FRAGMENTS = 64;
const MAX_FRAGMENT_BYTES = 8 * 1024 * 1024;


function splitBlock(bytes, where) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 12) bad(`${where}：附加块片段太短（至少 12 字节）`, 'fragment');
  const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (sig !== '8BIM' && sig !== '8B64') bad(`${where}：附加块片段不以 8BIM/8B64 开头（切错区间了？）`, 'fragment');
  const key = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const len = dv.getUint32(8);
  if (12 + len > bytes.length) bad(`${where}：${key} 块长度 ${len} 超出片段本身（${bytes.length - 12}）`, 'fragment');
  return { sig, key, len, data: bytes.subarray(12, 12 + len) };
}


function editBlendBytes(src, op) {
  if (src.length !== 8) bad('layerBlend 片段必须正好 8 字节（blendKey/opacity/clipping/flags/filler）', 'fragment');
  const out = src.slice();
  if (op.blendKey !== undefined) {
    if (typeof op.blendKey !== 'string' || op.blendKey.length !== 4)
      bad(`blendKey 必须是 4 个字符（不足补空格，如 'mul '），收到 ${JSON.stringify(op.blendKey)}`, 'edit');
    if (!BLEND_KEYS.has(op.blendKey))
      bad(`blendKey "${op.blendKey}" 不是 PS 认识的混合模式；可用：${[...BLEND_KEYS].join(' ')}`, 'edit');
    for (let i = 0; i < 4; i++) out[i] = op.blendKey.charCodeAt(i) & 0xff;
  }
  if (op.opacity !== undefined) {
    if (!Number.isInteger(op.opacity) || op.opacity < 0 || op.opacity > 255)
      bad(`opacity 必须是 0…255 的整数（255 = 不透明），收到 ${JSON.stringify(op.opacity)}`, 'edit');
    out[4] = op.opacity & 0xff;
  }
  if (op.clipping !== undefined) {
    if (typeof op.clipping !== 'boolean' && op.clipping !== 0 && op.clipping !== 1)
      bad('clipping 必须是布尔值或 0/1', 'edit');
    out[5] = op.clipping ? 1 : 0;
  }
  if (op.visible !== undefined) {
    if (typeof op.visible !== 'boolean') bad('visible 必须是布尔值', 'edit');
    out[6] = op.visible ? (out[6] & ~0x02) : (out[6] | 0x02);   
  }
  return out;
}


function fragmentGuard(kind, out, ctx) {
  if (kind === 'layerBlend') {
    const k = String.fromCharCode(out[0], out[1], out[2], out[3]);
    if (!BLEND_KEYS.has(k)) throw new EditOpError(`产出的混合模式键「${k}」不合法`, 'writeback');
    return;
  }
  if (kind === 'layerBlock') {
    const b = splitBlock(out, '产出的附加块');
    if (b.key !== ctx.key) throw new EditOpError(`产出的附加块 key 是 ${b.key}，期望 ${ctx.key}`, 'writeback');
    if (b.key === 'TySh') {
      let t;
      try { t = parseTyShData(b.data); }
      catch (e) { throw new EditOpError('产出的 TySh 块无法重新解析：' + (e && e.message || e), 'writeback'); }
      if (ctx.text !== undefined && t.text && t.text['Txt '] !== ctx.text)
        throw new EditOpError('产出的 TySh 块里读回的文字与请求不一致', 'writeback');
    }
    return;
  }

}








export function runIncrementalOps(req) {
  const { doc = {}, fragments = [], ops = [] } = req || {};
  if (!Array.isArray(fragments)) bad('fragments 必须是数组', 'fragment');
  if (fragments.length > MAX_INCREMENTAL_FRAGMENTS)
    bad(`一次最多 ${MAX_INCREMENTAL_FRAGMENTS} 个片段，收到 ${fragments.length}`, 'fragment');
  const psb = !!doc.psb;
  const byId = new Map();
  for (const f of fragments) {
    if (!f || typeof f.id !== 'string' || !f.id) bad('片段缺少 id', 'fragment');
    if (byId.has(f.id)) bad(`片段 id「${f.id}」重复`, 'fragment');
    byId.set(f.id, f);
  }

  const results = [], warnings = [];
  const patched = new Map();        
  const sideEffects = [];
  const pick = (op, i, kind, key) => {
    const want = key ? `${kind}:${op.index}:${key}:0` : `${kind}:${op.index}`;
    const f = byId.get(want)
      || fragments.find(x => x.kind === kind && x.layerIndex === op.index && (!key || (x.meta && x.meta.key === key)));
    if (!f) {
      const e = new EditOpError(`ops[${i}]「${op.op}」缺少片段 ${want}`, 'fragment');
      e.need = [{ kind, layerIndex: op.index, ...(key ? { key } : {}) }];
      throw e;
    }
    return f;
  };

  ops.forEach((raw, i) => {
    let op;
    try { op = normalizeIncrementalOp(raw); }
    catch (e) { bad(`ops[${i}]：${e.message}`, 'op'); }
    
    try { incrementalFragmentSpecs(raw); } catch (e) { bad(`ops[${i}]：${e.message}`, 'op'); }
    const rec = { i, op: op.op, alias: op._alias || null, ok: true, fragments: [] };

    if (op.op === 'setLayerProps') {
      const uni = op.unicodeName !== undefined ? op.unicodeName : op.name;
      if (uni !== undefined) {
        if (typeof uni !== 'string' || !uni.length) bad(`ops[${i}]：图层名必须是非空字符串`, 'edit');
        if (uni.length > 255) bad(`ops[${i}]：图层名太长（${uni.length} 字符 > 255）`, 'edit');
      }
      if (['visible', 'opacity', 'clipping', 'blendKey'].some(k => op[k] !== undefined)) {
        const f = pick(op, i, 'layerBlend');
        const cur = patched.get(f.id)?.data || f.data;
        const out = editBlendBytes(cur, op);
        fragmentGuard('layerBlend', out);
        patched.set(f.id, { data: out });
        rec.fragments.push(f.id);
      }
      if (uni !== undefined) {
        const f = pick(op, i, 'layerBlock', 'luni');
        const out = buildBlock('luni', encodeUnicode(uni), psb);
        fragmentGuard('layerBlock', out, { key: 'luni' });
        patched.set(f.id, { data: out });
        rec.fragments.push(f.id);
      }
      if (op.name !== undefined) {
        const f = pick(op, i, 'layerName');
        const { bytes, lossy } = encodePascalName(op.name);
        if (lossy) warnings.push(`ops[${i}]：Pascal 名含非 ASCII 字符，已按 '?' 落地（真名在 luni 块里，PS 显示的是 luni）`);
        patched.set(f.id, { data: bytes });
        rec.fragments.push(f.id);
      }
      rec.changedFields = ['name', 'unicodeName', 'visible', 'opacity', 'clipping', 'blendKey'].filter(k => op[k] !== undefined);
      rec.note = `图层 ${op.index} → ${rec.changedFields.join('/')}`;
      results.push(rec);
      return;
    }

    if (op.op === 'setText') {
      if (typeof op.text !== 'string') bad(`ops[${i}]：text 必须是字符串`, 'edit');
      const f = pick(op, i, 'layerBlock', 'TySh');
      const blk = splitBlock(patched.get(f.id)?.data || f.data, `ops[${i}] 的 TySh 片段`);
      if (blk.key !== 'TySh') bad(`ops[${i}]：片段 ${f.id} 是 ${blk.key} 块，不是 TySh`, 'fragment');
      let layerLike;
      try { layerLike = parseTyShData(blk.data); }
      catch (e) { bad(`ops[${i}]：TySh 块解析失败（${e && e.message || e}）`, 'fragment'); }
      const opts = { ...(op.opts || {}) };
      if (opts.font && layerLike.text && layerLike.text['EngineData'] && layerLike.text['EngineData'].length) {
        
        const ed = parseEngineData(layerLike.text['EngineData']);
        setEngineFont(ed, opts.font);
        opts.engineData = ed;
      }
      let data;
      try { data = buildTyShFromText(layerLike, op.text, opts); }
      catch (e) { bad(`ops[${i}]：改文字失败（${e && e.message || e}）`, 'edit'); }
      const out = buildBlock('TySh', data, psb);
      const wanted = String(op.text).replace(/\r?\n/g, '\r');
      fragmentGuard('layerBlock', out, { key: 'TySh', text: wanted });
      patched.set(f.id, { data: out });
      rec.fragments.push(f.id);
      
      
      if (!opts.keepTxt2) sideEffects.push({ type: 'removeGlobalBlocks', keys: ['Txt2'] });
      else warnings.push(`ops[${i}]：keepTxt2 保留了全局 Txt2，PS 打开可能仍显示旧文字`);
      rec.changed = true;
      rec.note = `图层 ${op.index} 文字 → ${op.text.length} 字符`;
      results.push(rec);
      return;
    }

    bad(`不支持的增量操作 ${op.op}`, 'op');
  });

  const outFragments = [];
  for (const [id, v] of patched) {
    const f = byId.get(id);
    if (v.data.length > MAX_FRAGMENT_BYTES) bad(`片段 ${id} 产出 ${v.data.length} 字节，超过上限`, 'fragment');
    outFragments.push({ id, kind: f.kind, layerIndex: f.layerIndex, offset: f.offset, length: f.length, checksum: f.checksum, data: v.data, newLength: v.data.length, newChecksum: fragmentChecksum(v.data) });
  }
  
  const seenSe = new Set();
  const dedupSe = sideEffects.filter(s => { const k = JSON.stringify(s); if (seenSe.has(k)) return false; seenSe.add(k); return true; });
  return { fragments: outFragments, sideEffects: dedupSe, results, warnings };
}



function firstDiff(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : n;
}









export function guard(buffer) {
  const u8 = toU8(buffer);
  const lint = lintPsd(u8);
  const warnings = [...(lint.warnings || [])];

  let doc = null, parseError = null;
  try { doc = parsePsdDocument(u8); }
  catch (e) { parseError = String(e && e.message || e); }
  if (doc && doc.warnings) for (const w of doc.warnings) warnings.push('解析：' + w);

  let roundTripIdentical = false, firstDiffOffset = -1, roundTripError = null;
  if (doc) {
    try {
      const re = toU8(serializePsdDocument(doc));
      firstDiffOffset = firstDiff(u8, re);
      roundTripIdentical = firstDiffOffset === -1;
    } catch (e) { roundTripError = String(e && e.message || e); firstDiffOffset = -2; }
  }

  return {
    ok: !!lint.ok && !parseError && roundTripIdentical,
    lint: { ok: !!lint.ok, errors: lint.errors || [], warnings: lint.warnings || [], summary: lint.summary },
    warnings,
    parseOk: !parseError, parseError,
    roundTripIdentical, firstDiffOffset,
    ...(roundTripError ? { roundTripError } : {}),
    bytes: u8.length,
  };
}

export default { runIncrementalOps, guard, EditOpError };

import { effectsToBytes } from './asl.js';
import { writeLayerMask } from './psd-layer.js';
import { writeAdditionalBlock } from './psd-additional.js';


const ascii = s => Uint8Array.from([...s].map(c => c.charCodeAt(0) & 255));
const u16 = n => Uint8Array.from([(n >>> 8) & 255, n & 255]);
const u32 = n => Uint8Array.from([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const u64 = n => { const b = new Uint8Array(8), d = new DataView(b.buffer); d.setBigUint64(0, BigInt(n)); return b; };
const cat = parts => { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let at = 0; for (const p of parts) { o.set(p, at); at += p.length; } return o; };
const partLen = p => p instanceof Blob ? p.size : p.length;
class Chunks { constructor(parts = []) { this.parts = parts; this.length = parts.reduce((n, p) => n + partLen(p), 0); } }
const flatten = (parts, out = []) => { for (const p of parts) p instanceof Chunks ? flatten(p.parts, out) : out.push(p); return out; };
const packBits = row => { const out = new Uint8Array(row.length + ((row.length + 127) >> 7) + 8); let i = 0, o = 0; const runAt = p => { const v = row[p]; let n = 1; while (p + n < row.length && n < 128 && row[p + n] === v) n++; return n; }; while (i < row.length) { const run = runAt(i); if (run >= 3) { out[o++] = 257 - run; out[o++] = row[i]; i += run; continue; } const start = i; i += run; while (i < row.length && i - start < 128) { const n = runAt(i); if (n >= 3 || i - start + n > 128) break; i += n; } const n = i - start; out[o++] = n - 1; out.set(row.subarray(start, i), o); o += n; } return out.subarray(0, o); };






const PACK_WORKER_SRC = `self.packBits = row => { const out = new Uint8Array(row.length + ((row.length + 127) >> 7) + 8); let i = 0, o = 0; const runAt = p => { const v = row[p]; let n = 1; while (p + n < row.length && n < 128 && row[p + n] === v) n++; return n; }; while (i < row.length) { const run = runAt(i); if (run >= 3) { out[o++] = 257 - run; out[o++] = row[i]; i += run; continue; } const start = i; i += run; while (i < row.length && i - start < 128) { const n = runAt(i); if (n >= 3 || i - start + n > 128) break; i += n; } const n = i - start; out[o++] = n - 1; out.set(row.subarray(start, i), o); o += n; } return out.subarray(0, o); };
self.onmessage = e => {
  const { id, jobs } = e.data;              // jobs: [{seq, buf}]
  const packed = [], transfer = [];
  for (const j of jobs) {
    const p = self.packBits(new Uint8Array(j.buf));
    packed.push({ seq: j.seq, len: p.length, buf: p.buffer });
    transfer.push(p.buffer);
  }
  self.postMessage({ id, sliceIdx: e.data.sliceIdx, packed }, transfer);
};`;



const ZIP_WORKER_SRC = `let writers=[],parts=[],chain=Promise.resolve();
async function init(){
  writers=[];parts=[];
  for(let i=0;i<4;i++){const cs=new CompressionStream('deflate');const w=cs.writable.getWriter();const p=[];parts.push(p);writers.push(w);
    (async()=>{const r=cs.readable.getReader();for(;;){const {done,value}=await r.read();if(done)break;p.push(value);}})();}
}
self.onmessage=e=>{const d=e.data;chain=chain.then(async()=>{
  if(d.type==='init')return init();
  if(d.type==='rows'){for(let i=0;i<4;i++)await writers[i].write(d.band[i]);return;}
  if(d.type==='end'){const blobs=[];for(let i=0;i<4;i++){await writers[i].close();blobs.push(new Blob(parts[i]));}
    self.postMessage({type:'done',blobs});}
}).catch(err=>self.postMessage({type:'error',message:String(err&&err.message||err)}));};`;
function makeZipWorker(){
  if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL?.createObjectURL !== 'function') return null;
  let url = null;
  try {
    url = URL.createObjectURL(new Blob([ZIP_WORKER_SRC], { type: 'text/javascript' }));
    const w = new Worker(url);
    const done = new Promise((resolve, reject) => {
      w.onmessage = e => { if (e.data.type === 'done') resolve(e.data.blobs); else if (e.data.type === 'error') reject(new Error(e.data.message)); };
      w.onerror = e => reject(new Error(e.message || 'ZIP Worker 失败'));
    });
    w.postMessage({ type: 'init' });
    return {
      write(band) { const copy = band.map(b => b); w.postMessage({ type: 'rows', band: copy }, copy.map(b => b.buffer)); },
      close() { w.postMessage({ type: 'end' }); return done.finally(() => { try { w.terminate(); } catch {} if (url) URL.revokeObjectURL(url); }); },
    };
  } catch { if (url) URL.revokeObjectURL(url); return null; }
}
let packPool = null, packPoolBroken = false, packIdleTimer = null;
function releasePackPool() {
  if (packIdleTimer) { clearTimeout(packIdleTimer); packIdleTimer = null; }
  try { packPool?.terminate(); } catch {}
  packPool = null;
}
function packWorkers() {
  if (packPoolBroken || typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL?.createObjectURL !== 'function') return null;
  if (packPool) return packPool;
  try {
    const url = URL.createObjectURL(new Blob([PACK_WORKER_SRC], { type: 'text/javascript' }));
    const n = Math.max(1, Math.min(4, (typeof navigator !== 'undefined' && navigator.hardwareConcurrency || 4) - 1));
    const pending = new Map();
    const workers = [];
    for (let i = 0; i < n; i++) {
      const w = new Worker(url);
      w.onmessage = e => { const r = pending.get(e.data.id); if (r) r(e.data.packed, e.data.sliceIdx); };
      w.onerror = () => { packPoolBroken = true; };
      workers.push(w);
    }
    packPool = {



      compress(jobs) {
        if (packIdleTimer) { clearTimeout(packIdleTimer); packIdleTimer = null; }
        return new Promise(resolve => {
          if (packPoolBroken || !workers.length) { resolve(jobs.map(j => ({ seq: j.seq, packed: packBits(j.row) }))); return; }
          const id = packPool.seq = (packPool.seq || 0) + 1;
          const chunk = 64;
          const slices = [];
          for (let k = 0; k < jobs.length; k += chunk) slices.push(jobs.slice(k, k + chunk));
          const got = new Array(slices.length).fill(null);
          let done = 0, failed = false;
          pending.set(id, (packed, sliceIdx) => {
            if (failed) return;
            got[sliceIdx] = packed;
            if (++done < slices.length) return;
            pending.delete(id);
            const bySeq = new Map();
            for (const part of got) if (part) for (const p of part) bySeq.set(p.seq, p);
            resolve(jobs.map(j => {
              const r = bySeq.get(j.seq);
              return { seq: j.seq, packed: r ? new Uint8Array(r.buf, 0, r.len) : packBits(j.row) };
            }));


            packIdleTimer = setTimeout(() => {
              packIdleTimer = null;
              try { packPool?.terminate(); } catch {}
              packPool = null;
            }, 800);
          });
          const fail = () => { if (failed) return; failed = true; pending.delete(id); resolve(jobs.map(j => ({ seq: j.seq, packed: packBits(j.row) }))); packIdleTimer = setTimeout(() => { packIdleTimer = null; try { packPool?.terminate(); } catch {} packPool = null; }, 800); };
          packPool.fail = fail;
          slices.forEach((slice, si) => {
            const w = workers[si % workers.length];
            try { w.postMessage({ id, sliceIdx: si, jobs: slice.map(j => ({ seq: j.seq, buf: j.row.buffer.slice() })) }); }
            catch { fail(); }
          });
        });
      },
      terminate() { for (const w of workers) w.terminate(); URL.revokeObjectURL(url); },
    };

    for (const w of workers) w.onerror = () => { packPoolBroken = true; packPool?.fail?.(); };
    return packPool;
  } catch { packPoolBroken = true; return null; }
}

async function packRowsAsync(rowList) {
  const pool = rowList.length >= 8 ? packWorkers() : null;
  if (!pool) return rowList.map((row, seq) => packBits(row));
  const jobs = rowList.map((row, seq) => ({ seq, row }));
  const res = await pool.compress(jobs);
  return res.sort((a, b) => a.seq - b.seq).map(r => r.packed);
}
const lenField = (n, psb) => psb ? u64(n) : u32(n);
const signed32 = n => u32(n | 0);
const abort = signal => { if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException('导出已取消', 'AbortError'); };
const pascal = name => { const a = [Math.min(255, [...String(name || '图层 0')].length)]; for (const c of [...String(name || '图层 0')].slice(0, 255)) a.push(c.charCodeAt(0) < 128 ? c.charCodeAt(0) : 63); while (a.length % 4) a.push(0); return Uint8Array.from(a); };
const luni = name => { const chars = [...String(name || '图层 0')], body = [0, 0, 0, chars.length]; for (const c of chars) { const n = c.codePointAt(0); body.push((n >>> 8) & 255, n & 255); } while (body.length % 4) body.push(0); return cat([ascii('8BIM'), ascii('luni'), u32(body.length), Uint8Array.from(body)]); };

const block = (key, data) => { const len = data.length + ((4 - data.length % 4) % 4), out = new Uint8Array(12 + len); out.set(ascii('8BIM')); out.set(ascii(key), 4); new DataView(out.buffer).setUint32(8, len); out.set(data, 12); return out; };
const f64 = v => { const b = new Uint8Array(8); new DataView(b.buffer).setFloat64(0, v); return b; };
const COLOR_INDEX = { none: 0, red: 1, orange: 2, yellow: 3, green: 4, blue: 5, violet: 6, gray: 7, grey: 7 };


const metaBlocks = (meta, id) => {
  const m = meta || {};
  const locks = m.locks || {};
  const flags = m.lockFlags ?? ((locks.transparency ? 1 : 0) | (locks.composite ? 2 : 0) | (locks.position ? 4 : 0) | (locks.nesting ? 8 : 0) | (locks.all ? 0x80000000 : 0));
  const cl = typeof m.colorLabel === 'string' ? (COLOR_INDEX[m.colorLabel] ?? 0) : (Number.isFinite(m.colorLabel) ? m.colorLabel : 0);
  return cat([
    block('lyid', u32(id >>> 0)),
    block('lnsr', ascii(String(m.nameSource || 'layr').padEnd(4).slice(0, 4))),
    block('clbl', Uint8Array.of(m.blendClipped === false ? 0 : 1, 0, 0, 0)),
    block('infx', Uint8Array.of(m.blendInterior ? 1 : 0, 0, 0, 0)),
    block('knko', Uint8Array.of((m.knockout || 0) & 255, 0, 0, 0)),
    block('lspf', u32(flags >>> 0)),
    block('lclr', cat([u16(cl & 0xffff), new Uint8Array(6)])),
    block('shmd', u32(0)),
    block('fxrp', cat([f64(0), f64(0)])),
  ]);
};
const blendKey = (mode) => String(mode || 'norm').padEnd(4, ' ').slice(0, 4);
const effectBlock = effects => effects ? block('lfx2', cat([u32(0), u32(16), effectsToBytes(effects)])) : new Uint8Array(0);


const maskSection = mask => {
  if (!mask) return new Uint8Array(0);
  const params = mask.parameters || null;
  const flags = ((mask.flags ?? 0) & 0xff) & ~0x11 | (params ? 0x10 : 0);
  return writeLayerMask({ present: true, top: mask.top | 0, left: mask.left | 0, bottom: mask.bottom | 0, right: mask.right | 0,
    defaultColor: mask.defaultColor ?? 0, flags, parameters: params, _withLength: true });
};
const layerExtra = (name, effects, fillOpacity = 255, mask = null, meta = null, id = 0) => cat([mask ? maskSection(mask) : u32(0), u32(0), pascal(name), luni(name), block('iOpa', Uint8Array.of(fillOpacity & 255)), effectBlock(effects), metaBlocks(meta, id)]);



const groupItem = ({ name, groupType, blendMode = 'pass', opacity = 255, hidden = false, effects = null, meta = null }, psb, channels = null, mask = null, id = 0) => {
  const type = groupType === 2 ? 2 : groupType === 3 ? 3 : 1;
  const recBlend = type === 3 ? 'norm' : (blendMode === 'pass' ? 'norm' : blendMode);
  const model = type === 3 ? { sectionType: 3 }
    : { sectionType: type, blendSig: '8BIM', blendKey: blendKey(blendMode), subType: 0 };
  const ids = mask ? [-1, 0, 1, 2, -2] : [-1, 0, 1, 2];
  const chans = channels && channels.length === ids.length ? channels : ids.map(() => new Chunks([u16(0)]));
  const extra = cat([
    mask ? maskSection(mask) : u32(0), u32(0), pascal(name), luni(name),
    effects ? effectBlock(effects) : new Uint8Array(0),
    block('lsct', writeAdditionalBlock('lsct', model, { psb: false })),
    metaBlocks(meta, id),
  ]);
  const rec = cat([
    signed32(0), signed32(0), signed32(0), signed32(0), u16(ids.length),
    ...ids.map((id, k) => cat([u16(id & 0xffff), lenField(chans[k].length, psb)])),


    ascii('8BIM'), ascii(blendKey(recBlend)), Uint8Array.of(opacity & 255, 0, 0x18 | (hidden ? 2 : 0), 0),
    u32(extra.length), extra,
  ]);
  return { rec, chans };
};
const channel = (rows, height, psb, cb, empty = false, skipTableCount = 0, counts = null) => {
  if (empty) return new Chunks([u16(0)]);
  const table = new Uint8Array((height + skipTableCount) * cb), dv = new DataView(table.buffer);
  if (counts) for (let y = 0; y < height; y++) psb ? dv.setUint32(y * 4, counts[y]) : dv.setUint16(y * 2, counts[y]);
  else rows.forEach((p, y) => psb ? dv.setUint32(y * 4, partLen(p)) : dv.setUint16(y * 2, partLen(p)));
  return new Chunks([u16(1), table, ...rows]);
};
const record = ({ top = 0, left = 0, bottom = 0, right = 0, channels, name, blend = 'norm', opacity = 255, clipping = 0, hidden = false, fillOpacity = 255, effects = null, mask = null, meta = null, id = 0 }, psb) => {
  const ids = mask ? [-1, 0, 1, 2, mask.channel ?? -2] : [-1, 0, 1, 2];
  const extra = layerExtra(name, effects, fillOpacity, mask, meta, id);
  return cat([
    signed32(top), signed32(left), signed32(bottom), signed32(right), u16(ids.length),
    ...ids.map((id, i) => cat([u16(id & 0xffff), lenField(channels[i].length, psb)])),
    ascii('8BIM'), ascii(blendKey(blend)), Uint8Array.of(opacity & 255, clipping ? 1 : 0, hidden ? 2 : 0, fillOpacity & 255),
    u32(extra.length), extra,
  ]);
};
function rgbaRows(L) {
  const rows = [0, 1, 2, 3].map(() => new Uint8Array(L.width)), packed = [];
  for (let c = 0; c < 4; c++) packed.push(packBits(rows[c]));
  return packed;
}




export async function writeLazyRasterPsd({ width, height, name = '图层 0', readTile, psb = width > 30000 || height > 30000, extraLayers = [], onProgress = null, abortSignal = null, asBlob = false,
  blend = 'norm', opacity = 255, clipping = 0, hidden = false, fillOpacity = 255, effects = null, mask = null, resources = null,
  meta = null, layerIdBase = 1, globalBlocks = null, zipChannels = false } = {}) {
  if (!(width > 0 && height > 0) || typeof readTile !== 'function') throw new Error('惰性 PSD 写回参数无效');
  const cb = psb ? 4 : 2, tileSize = 256, chanOrder = [3, 0, 1, 2];
  const showBase = !hidden, baseA = showBase ? (opacity / 255) * (fillOpacity / 255) : 0;
  const bodies = chanOrder.map(() => []), counts = chanOrder.map(() => new Uint32Array(height));
  const compCounts = [0, 1, 2].map(() => new Uint32Array(height)), compBodies = [0, 1, 2].map(() => []);




  const zipWanted = !!zipChannels && typeof CompressionStream === 'function';
  const newZipSink = () => {
    const cs = new CompressionStream('deflate');
    const writer = cs.writable.getWriter(), parts = [];
    const pump = (async () => {
      const reader = cs.readable.getReader();
      for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); }
    })();
    return { async write(bytes) { await writer.write(bytes); }, async close() { await writer.close(); await pump; return parts; } };
  };
  const zipWorkerMode = zipWanted && asBlob && width * height > 300e6;
  const zipWorker = zipWorkerMode ? makeZipWorker() : null;
  const zipBaseSinks = zipWanted && !zipWorker ? chanOrder.map(newZipSink) : null;

  const maskSpec = (M, channelId = -2) => {
    if (!M) return null;
    const left = Number(M.left) | 0, top = Number(M.top) | 0;
    const mw = Math.max(0, (Number(M.right) | 0) - left), mh = Math.max(0, (Number(M.bottom) | 0) - top);
    const dense = M.gray && mw > 0 && mh > 0 && M.gray.length >= mw * mh ? M.gray : null;
    const reader = typeof M.readTile === 'function' && mw > 0 && mh > 0 ? M.readTile : null;
    if (!(dense || reader)) return null;
    return { left, top, mw, mh, dense, reader, filled: true, channel: channelId,
      counts: new Uint32Array(mh), bodies: [], chRow: new Uint8Array(mw),
      header: { top, left, bottom: top + mh, right: left + mw, defaultColor: M.defaultColor ?? 0,
        flags: (M.flags ?? 0) & ~1, parameters: M.parameters || null, channel: channelId } };
  };
  const baseMask = maskSpec(mask);
  let nextLayerId = layerIdBase;
  const takeLayerId = () => nextLayerId++;
  const extras = extraLayers.map(L0 => {
    const L = L0 || {}, bx = L.bounds || {};
    const top = Number(bx.top) | 0, left = Number(bx.left) | 0;
    const lw = Math.max(0, (bx.right | 0) - left), lh = Math.max(0, (bx.bottom | 0) - top);
    const dense = L.rgba && lw > 0 && lh > 0 && L.rgba.length === lw * lh * 4 ? L.rgba : null;
    const reader = typeof L.readTile === 'function' && lw > 0 && lh > 0 ? L.readTile : null;


    const empty = !!L.empty && !dense && !reader && lw > 0 && lh > 0;
    const zip = !!zipChannels && typeof CompressionStream === 'function' && width * height <= 300e6 && lw * lh >= 16e6;
    return { L, top, left, lw, lh, dense, reader, empty, emptyRow: empty ? new Uint8ClampedArray(lw * 4) : null,
      filled: !!(dense || reader || empty), mask: maskSpec(L.mask, L.mask?.channel ?? -2), meta: L.meta || null,
      zip, zipSinks: zip ? chanOrder.map(newZipSink) : null,
      counts: chanOrder.map(() => new Uint32Array(lh)), bodies: chanOrder.map(() => []),
      chRows: chanOrder.map(() => new Uint8Array(lw)) };
  });
  abort(abortSignal);
  if (onProgress) try { onProgress(Math.floor(height * 0.04), height * 1.08); } catch {}


  const prepareExtraBand = async (e, gy0, gy1) => {
    e.band = null;
    if (!e.filled || gy1 <= e.top || gy0 >= e.top + e.lh) return;
    if (!e.reader) { e.band = {}; return; }
    const x1 = e.left + e.lw, tiles = [];
    for (let ty = Math.floor(gy0 / 256) * 256; ty < gy1; ty += 256) {
      for (let tx = Math.floor(e.left / 256) * 256; tx < x1; tx += 256) {
        abort(abortSignal);
        tiles.push({ x: tx, y: ty, t: await e.reader(tx, ty) });
        abort(abortSignal);
      }
    }
    e.band = { tiles, row: new Uint8ClampedArray(e.lw * 4) };
  };
  const extraRow = (e, gy) => {
    const sy = gy - e.top;
    if (e.empty) return e.emptyRow;
    if (e.dense) return e.dense.subarray(sy * e.lw * 4, (sy + 1) * e.lw * 4);
    const row = e.band?.row; if (!row) return null;
    row.fill(0);
    for (const { t } of e.band.tiles) {
      if (!t || gy < t.y || gy >= t.y + t.height) continue;
      const x0 = Math.max(e.left, t.x), x1 = Math.min(e.left + e.lw, t.x + t.width);
      for (let gx = x0; gx < x1; gx++) {
        const si = ((gy - t.y) * t.width + (gx - t.x)) * 4, di = (gx - e.left) * 4;
        row[di] = t.data[si]; row[di + 1] = t.data[si + 1];
        row[di + 2] = t.data[si + 2]; row[di + 3] = t.data[si + 3];
      }
    }
    return row;
  };
  const prepareMaskBand = async (m, gy0, gy1) => {
    if (!m) return;
    m.band = null;
    if (!m.filled || gy1 <= m.top || gy0 >= m.top + m.mh) return;
    if (!m.reader) { m.band = {}; return; }
    const x1 = m.left + m.mw, tiles = [];
    for (let ty = Math.floor(gy0 / 256) * 256; ty < gy1; ty += 256) {
      for (let tx = Math.floor(m.left / 256) * 256; tx < x1; tx += 256) {
        abort(abortSignal);
        tiles.push({ x: tx, y: ty, t: await m.reader(tx, ty) });
        abort(abortSignal);
      }
    }
    m.band = { tiles, row: new Uint8Array(m.mw) };
  };
  const maskRow = (m, gy) => {
    const sy = gy - m.top;
    if (m.dense) return m.dense.subarray(sy * m.mw, (sy + 1) * m.mw);
    const row = m.band?.row; if (!row) return null;
    row.fill(0);
    for (const { t } of m.band.tiles) {
      if (!t || gy < t.y || gy >= t.y + t.height) continue;
      const x0 = Math.max(m.left, t.x), x1 = Math.min(m.left + m.mw, t.x + t.width);
      for (let gx = x0; gx < x1; gx++)
        row[gx - m.left] = t.data[(gy - t.y) * t.width + gx - t.x];
    }
    return row;
  };
  for (let y0 = 0; y0 < height; y0 += tileSize) {
    abort(abortSignal);
    const bandH = Math.min(tileSize, height - y0), tiles = [];
    for (let x = 0; x < width; x += tileSize) { abort(abortSignal); tiles.push(await readTile(x, y0)); abort(abortSignal); }
    for (const e of extras) {
      e.bandParts = asBlob ? chanOrder.map(() => []) : null;
      await prepareExtraBand(e, y0, y0 + bandH);
    }
    if (baseMask) { baseMask.bandParts = asBlob ? [] : null; await prepareMaskBand(baseMask, y0, y0 + bandH); }
    for (const e of extras) if (e.mask) { e.mask.bandParts = asBlob ? [] : null; await prepareMaskBand(e.mask, y0, y0 + bandH); }

    const mergedRows = [0, 1, 2].map(() => new Uint8Array(width));
    const bandParts = asBlob ? chanOrder.map(() => []) : null, bandComp = asBlob ? [0, 1, 2].map(() => []) : null;

    const zipBaseBuffers = zipWanted ? chanOrder.map(() => new Uint8Array(width * bandH)) : null;
    for (const e of extras) if (e.zip) e.zipBand = chanOrder.map(() => new Uint8Array(e.lw * bandH));


    const packQueue = [];
    let rowExtraTouched = false;
    const queueRow = (row, push) => packQueue.push({ row, push });
    for (let yy = 0; yy < bandH; yy++) {
      rowExtraTouched = false;
      const rows = chanOrder.map(() => new Uint8Array(width)), merged = new Uint8ClampedArray(width * 4); let x = 0;
      for (const t of tiles) {
        if (!t) { x += tileSize; continue; }
        const w = Math.min(t.width, width - x);
        for (let xx = 0; xx < w; xx++) {


          const q = (yy * t.width + xx) * 4, d = (x + xx) * 4;
          rows[0][x + xx] = t.data[q + 3];
          rows[1][x + xx] = t.data[q];
          rows[2][x + xx] = t.data[q + 1];
          rows[3][x + xx] = t.data[q + 2];
          if (baseA > 0) {
            merged[d] = t.data[q]; merged[d + 1] = t.data[q + 1]; merged[d + 2] = t.data[q + 2]; merged[d + 3] = Math.round(t.data[q + 3] * baseA);
          }
        }
        x += w;
      }
      for (const e of extras) {
        const gy = y0 + yy;
        if (!e.filled || gy < e.top || gy >= e.top + e.lh) continue;
        const rgba = extraRow(e, gy);
        if (!rgba) continue;

        for (let ox = 0; ox < e.lw; ox++) {
          const si = ox * 4;
          e.chRows[0][ox] = rgba[si + 3];
          e.chRows[1][ox] = rgba[si];
          e.chRows[2][ox] = rgba[si + 1];
          e.chRows[3][ox] = rgba[si + 2];
        }
        for (let c = 0; c < chanOrder.length; c++) {
          const gy2 = gy, c2 = c, e2 = e;
          if (e2.zip) { e2.zipBand[c2].set(e2.chRows[c2], (gy - y0) * e2.lw); continue; }

          queueRow(e2.chRows[c].slice(), p => { (e2.bandParts ? e2.bandParts[c2] : e2.bodies[c2]).push(p); e2.counts[c2][gy2 - e2.top] = p.length; });
        }
        if (e.L.hidden) continue;
        const sa = ((e.L.opacity ?? 255) / 255) * ((e.L.fillOpacity ?? 255) / 255);
        for (let ox = 0; ox < e.lw; ox++) {
          const gx = e.left + ox; if (gx < 0 || gx >= width) continue;
          const si = ox * 4, di = gx * 4;
          let a = rgba[si + 3] / 255 * sa;
          if (e.L.clipping) a *= merged[di + 3] / 255;
          if (!(a > 0)) continue;
          const da = merged[di + 3] / 255, oa = a + da * (1 - a);
          for (let c = 0; c < 3; c++) merged[di + c] = oa ? Math.round((rgba[si + c] * a + merged[di + c] * da * (1 - a)) / oa) : 0;
          merged[di + 3] = Math.round(oa * 255);
          rowExtraTouched = true;
        }
      }
      for (const m of [baseMask, ...extras.map(e => e.mask)]) {
        if (!m || !m.filled) continue;
        const gy = y0 + yy;
        if (gy < m.top || gy >= m.top + m.mh) continue;
        const row = maskRow(m, gy); if (!row) continue;
        const mm = m, gy2 = gy;
        queueRow(row.slice(), p => { (mm.bandParts || mm.bodies).push(p); mm.counts[gy2 - mm.top] = p.length; });
      }




      if (rowExtraTouched || baseA <= 0) {
        for (let x = 0; x < width; x++) {
          mergedRows[0][x] = merged[x * 4];
          mergedRows[1][x] = merged[x * 4 + 1];
          mergedRows[2][x] = merged[x * 4 + 2];
        }
        if (zipWanted) for (let c = 0; c < chanOrder.length; c++) zipBaseBuffers[c].set(rows[c], yy * width);
        if (!zipWanted) for (let c = 0; c < chanOrder.length; c++) {
          const yy2 = yy, c2 = c;
          queueRow(rows[c], p => { (asBlob ? bandParts[c2] : bodies[c2]).push(p); counts[c2][y0 + yy2] = p.length; });
        }
        for (let c = 0; c < compBodies.length; c++) {
          const yy2 = yy, c2 = c;
          queueRow(mergedRows[c].slice(), p => { (asBlob ? bandComp[c2] : compBodies[c2]).push(p); compCounts[c2][y0 + yy2] = p.length; });
        }
      } else {
        if (zipWanted) {
          for (let c = 0; c < chanOrder.length; c++) zipBaseBuffers[c].set(rows[c], yy * width);


          for (let c = 0; c < compBodies.length; c++) {
            const yy2 = yy, c2 = c;
            queueRow(rows[c + 1].slice(), p => { (asBlob ? bandComp[c2] : compBodies[c2]).push(p); compCounts[c2][y0 + yy2] = p.length; });
          }
        } else {

          const baseEntries = [];
          for (let c = 0; c < chanOrder.length; c++) {
            const yy2 = yy, c2 = c;
            const entry = { row: rows[c], also: null };
            entry.push = p => { (asBlob ? bandParts[c2] : bodies[c2]).push(p); counts[c2][y0 + yy2] = p.length; };
            if (c >= 1 && c - 1 < compBodies.length) {
              const c3 = c - 1;
              entry.also = p => { (asBlob ? bandComp[c3] : compBodies[c3]).push(p); compCounts[c3][y0 + yy2] = p.length; };
            }
            packQueue.push(entry);
            baseEntries.push(entry);
          }
        }
      }
    }

    {
      const packed = await packRowsAsync(packQueue.map(q => q.row));
      packQueue.forEach((q, k) => { q.push(packed[k]); if (q.also) q.also(packed[k]); });
      if (zipWorker) zipWorker.write(zipBaseBuffers);
      else if (zipWanted) await Promise.all(zipBaseSinks.map((s, c) => s.write(zipBaseBuffers[c])));
      for (const e of extras) if (e.zip) {
        const r0 = Math.max(y0, e.top), r1 = Math.min(y0 + bandH, e.top + e.lh);
        if (r1 > r0) await Promise.all(e.zipSinks.map((s, c) => s.write(e.zipBand[c].subarray((r0 - y0) * e.lw, (r1 - y0) * e.lw))));
      }
    }
    if (asBlob) {
      for (let c = 0; c < bandParts.length; c++) if (bandParts[c].length) bodies[c].push(new Blob(bandParts[c]));
      for (let c = 0; c < bandComp.length; c++) if (bandComp[c].length) compBodies[c].push(new Blob(bandComp[c]));
      for (const e of extras) for (let c = 0; c < chanOrder.length; c++)
        if (e.bandParts?.[c].length) e.bodies[c].push(new Blob(e.bandParts[c]));
      if (baseMask?.bandParts?.length) baseMask.bodies.push(new Blob(baseMask.bandParts));
      for (const e of extras) if (e.mask?.bandParts?.length) e.mask.bodies.push(new Blob(e.mask.bandParts));
    }
    for (const e of extras) e.band = null;
    if (baseMask) baseMask.band = null;
    for (const e of extras) if (e.mask) e.mask.band = null;
    if (onProgress) try { onProgress(Math.floor(height * 0.08 + (y0 + bandH) * 100 / height), height * 1.08); } catch {}
  }
  const zipBaseParts = zipWorker
    ? (await zipWorker.close()).map(b => [b])
    : (zipWanted ? await Promise.all(zipBaseSinks.map(sn => sn.close())) : null);
  const channelData = zipWanted
    ? zipBaseParts.map(parts => new Chunks([u16(2), ...parts]))
    : chanOrder.map((_, c) => channel(bodies[c], height, psb, cb, false, 0, counts[c]));
  if (baseMask) channelData.push(channel(baseMask.bodies, baseMask.mh, psb, cb, false, 0, baseMask.counts));
  for (const e of extras) {
    if (e.zip) {
      const parts = await Promise.all(e.zipSinks.map(sn => sn.close()));
      e.channels = parts.map(p => new Chunks([u16(2), ...p]));
    } else {
      e.channels = e.bodies.map((p, c) => channel(p, e.lh, psb, cb, !e.filled, 0, e.counts[c]));
    }
    if (e.mask) e.channels.push(channel(e.mask.bodies, e.mask.mh, psb, cb, false, 0, e.mask.counts));
  }
  const baseItem = () => ({ rec: record({ top: 0, left: 0, bottom: height, right: width, channels: channelData, name,
    blend, opacity, clipping, hidden, fillOpacity, effects, mask: baseMask?.header || null, meta, id: takeLayerId() }, psb), chans: channelData });


  const items = [];
  let basePlaced = false;
  for (const e of extras) {
    if (e.L && e.L.groupType != null) {

      items.push(groupItem(e.L, psb, e.channels, e.mask?.header || null, e.meta, takeLayerId()));
      continue;
    }
    if (e.L && e.L.isBase) { items.push(baseItem()); basePlaced = true; continue; }
    items.push({ rec: record({ top: e.top, left: e.left, bottom: e.top + e.lh, right: e.left + e.lw,
      channels: e.channels, name: e.L.name || '图层', blend: e.L.blendMode, opacity: e.L.opacity ?? 255,
      clipping: e.L.clipping, hidden: e.L.hidden, fillOpacity: e.L.fillOpacity ?? 255, effects: e.L.effects,
      mask: e.mask?.header || null, meta: e.meta, id: takeLayerId() }, psb), chans: e.channels });
  }
  if (!basePlaced) items.unshift(baseItem());
  const liBody = new Chunks([u16(items.length), ...items.map(it => it.rec), ...items.flatMap(it => it.chans)]);
  const liPad = liBody.length & 1 ? new Uint8Array(1) : new Uint8Array(0);
  const layerInfo = new Chunks([lenField(liBody.length + liPad.length, psb), liBody, liPad]);


  const globalExtra = globalBlocks ? (globalBlocks instanceof Uint8Array ? globalBlocks : new Uint8Array(globalBlocks)) : new Uint8Array(0);
  const globalMask = new Chunks([lenField(0, psb), globalExtra]);
  const layerMask = new Chunks([lenField(layerInfo.length + globalMask.length, psb), layerInfo, globalMask]);
  const compTable = new Uint8Array(height * compBodies.length * cb), compDv = new DataView(compTable.buffer);
  compCounts.forEach((rows, c) => rows.forEach((n, y) => {
    const at = (c * height + y) * cb;
    psb ? compDv.setUint32(at, n) : compDv.setUint16(at, n);
  }));
  const comp = new Chunks([u16(1), compTable, ...compBodies.flat()]);


  const resourceBytes = resources
    ? (resources instanceof Uint8Array ? resources : new Uint8Array(resources))
    : new Uint8Array(0);
  const header = cat([ascii('8BPS'), u16(psb ? 2 : 1), new Uint8Array(6), u16(3), u32(height), u32(width), u16(8), u16(3),
    u32(0), u32(resourceBytes.length), resourceBytes]);
  abort(abortSignal);
  const flat = flatten([header, layerMask, comp]);


  releasePackPool();
  if (asBlob) return new Blob(flat, { type: 'image/vnd.adobe.photoshop' });
  const bytes = new Uint8Array(flat.reduce((n, p) => n + p.length, 0));
  let at = 0; for (const p of flat) { abort(abortSignal); bytes.set(p, at); at += p.length; }
  releasePackPool();
  return bytes.buffer;
}

export default { writeLazyRasterPsd };

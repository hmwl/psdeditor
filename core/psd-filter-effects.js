

























const FE_BIG_KEYS = new Set(['LMsk', 'Lr16', 'Lr32', 'Layr', 'Mt16', 'Mt32', 'Mtrn', 'Alph', 'FMsk',
  'lnk2', 'lnkD', 'lnk3', 'lnkE', 'FEid', 'FXid', 'PxSD', 'cinf']);

function feToU8(buffer) {
  return buffer instanceof ArrayBuffer ? new Uint8Array(buffer)
       : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}
const feKey4 = (u8, o) => String.fromCharCode(u8[o], u8[o + 1], u8[o + 2], u8[o + 3]);




function feSections(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (dv.getUint32(0) !== 0x38425053) throw new Error('不是 PSD');
  const psb = dv.getUint16(4) === 2;
  let o = 26;
  o += 4 + dv.getUint32(o);                     
  o += 4 + dv.getUint32(o);                     
  const u64 = p => dv.getUint32(p) * 0x100000000 + dv.getUint32(p + 4);
  const lmiLen = psb ? u64(o) : dv.getUint32(o); o += psb ? 8 : 4;
  const lmiStart = o, lmiEnd = o + lmiLen;
  const liLen = psb ? u64(o) : dv.getUint32(o); o += psb ? 8 : 4;
  const liEnd = o + liLen;
  return { psb, lmiStart, lmiEnd, liEnd, mode: dv.getUint16(24), depth: dv.getUint16(22) };
}



function feLocateBlock(tail, psb, keys) {
  const dv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  const u64 = p => dv.getUint32(p) * 0x100000000 + dv.getUint32(p + 4);
  let o = 0;
  if (o + 4 <= tail.length) { o += 4 + dv.getUint32(o); }   
  while (o + 12 <= tail.length) {
    const sig = feKey4(tail, o);
    if (sig !== '8BIM' && sig !== '8B64') break;
    const k = feKey4(tail, o + 4);
    const big = sig === '8B64' || (psb && FE_BIG_KEYS.has(k));
    const len = big ? u64(o + 8) : dv.getUint32(o + 8);
    const dataStart = o + 8 + (big ? 8 : 4), dataEnd = dataStart + len;
    if (dataEnd > tail.length) break;
    if (keys.includes(k)) return { key: k, blockStart: o, lenOffset: o + 8, big, dataStart, dataEnd, len };
    o = dataEnd; while ((o - dataStart) % 4 && o < tail.length) o++;
  }
  return null;
}



function feParseEntries(data) {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u64 = p => dv.getUint32(p) * 0x100000000 + dv.getUint32(p + 4);
  const version = dv.getInt32(0);
  if (version < 1 || version > 3) throw new Error('FEid 版本非法：' + version);
  const entries = [];
  let o = 4;
  while (o + 8 <= data.length) {
    const length = u64(o); o += 8;
    const entryStart = o, entryEnd = o + length;
    if (length <= 0 || entryEnd > data.length) break;
    const idLen = data[o]; let id = ''; for (let i = 0; i < idLen; i++) id += String.fromCharCode(data[o + 1 + i]);
    o += 1 + idLen;
    const effectVersion = dv.getInt32(o); o += 4;
    const effectLength = u64(o); o += 8;
    const effStart = o;
    const rect = { top: dv.getInt32(o), left: dv.getInt32(o + 4), bottom: dv.getInt32(o + 8), right: dv.getInt32(o + 12) }; o += 16;
    const depth = dv.getInt32(o), maxChannels = dv.getInt32(o + 4); o += 8;
    const channels = [];
    for (let c = 0; c < maxChannels + 2; c++) {
      const exists = dv.getInt32(o); o += 4;
      if (!exists) { channels.push(null); continue; }
      const len = u64(o); o += 8;
      const compression = dv.getUint16(o);
      channels.push({ index: c, compression, data: data.subarray(o + 2, o + len) });
      o += len;
    }
    const effEnd = effStart + effectLength;
    let extra = null;
    let p = Math.max(o, effEnd);
    if (p < entryEnd && data[p]) {
      p++;
      const r = { top: dv.getInt32(p), left: dv.getInt32(p + 4), bottom: dv.getInt32(p + 8), right: dv.getInt32(p + 12) }; p += 16;
      const len = u64(p); p += 8;
      extra = { rect: r, compression: dv.getUint16(p), data: data.subarray(p + 2, p + len), raw: data.subarray(Math.max(o, effEnd), p + len) };
      p += len;
    }
    o = entryStart + length; while ((o - entryStart) % 4) o++;   
    entries.push({ id, effectVersion, rect, depth, maxChannels, channels, extra,
                   _entryStart: entryStart, _entryEnd: entryEnd, _effStart: effStart, _effEnd: effEnd,
                   _tail: data.subarray(p, entryEnd),
                   
                   __length: length, __effectLength: effectLength, __span: 8 + (o - entryStart) });
  }
  return { version, entries };
}







export function parseFilterEffectsBlock(bytes) {
  const data = feToU8(bytes);
  const m = feParseEntries(data);
  
  const last = m.entries[m.entries.length - 1];
  let consumed = 4;
  if (last) { consumed = last._entryStart - 8 + last.__span; }   
  m._tail = data.subarray(Math.min(consumed, data.length)).slice();
  return m;
}







export function parseFilterEffects(buffer) {
  const u8 = feToU8(buffer);
  const s = feSections(u8);
  const tail = u8.subarray(s.liEnd, s.lmiEnd);
  const blk = feLocateBlock(tail, s.psb, ['FEid', 'FXid']);
  if (!blk) return null;
  const parsed = feParseEntries(tail.subarray(blk.dataStart, blk.dataEnd));
  return { key: blk.key, version: parsed.version, entries: parsed.entries, psb: s.psb, mode: s.mode };
}




function feDecodeRle4(data, w, h) {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const out = new Uint8Array(w * h);
  let o = h * 4, p = 0;
  for (let y = 0; y < h; y++) {
    const end = o + dv.getUint32(y * 4);
    while (o < end && p < out.length) {
      let n = data[o++]; if (n > 127) n -= 256;
      if (n >= 0) { for (let i = 0; i <= n && p < out.length; i++) out[p++] = data[o++]; }
      else if (n !== -128) { const v = data[o++]; for (let i = 0; i < 1 - n && p < out.length; i++) out[p++] = v; }
    }
    o = end;
  }
  return out;
}

export function decodeFilterEffectsEntry(entry) {
  const w = entry.rect.right - entry.rect.left, h = entry.rect.bottom - entry.rect.top;
  if (entry.depth !== 8) throw new Error('只支持 8 位 FEid 解码');
  const get = c => {
    const ch = entry.channels[c];
    if (!ch) return null;
    if (ch.compression === 0) return ch.data.subarray(0, w * h);
    if (ch.compression === 1) return feDecodeRle4(ch.data, w, h);
    throw new Error('FEid 通道压缩方式不支持：' + ch.compression);
  };
  const r = get(0), g = get(1) || r, b = get(2) || r, a = get(entry.maxChannels + 1);
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = r ? r[i] : 0; rgba[i * 4 + 1] = g ? g[i] : 0; rgba[i * 4 + 2] = b ? b[i] : 0;
    rgba[i * 4 + 3] = a ? a[i] : 255;
  }
  return { rgba, width: w, height: h, rect: entry.rect };
}



export function filterEffectsIdOf(so) {
  if (!so) return null;
  if (typeof so.placedId === 'string') return so.placedId;
  const d = so._raw && so._raw.descriptor;            
  return (d && typeof d.placed === 'string') ? d.placed : null;
}

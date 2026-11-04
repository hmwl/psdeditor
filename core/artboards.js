






import { parsePsdFull } from './psd-parse.js';
import { parseAdditionalBlock } from './psd-additional.js';

const asU8 = buf => buf instanceof Uint8Array ? buf : new Uint8Array(buf);
const asAB = buf => buf instanceof Uint8Array ? buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) : buf;


export function listArtboards(buffer) {
  const u8 = asU8(buffer), ab = asAB(buffer);
  const list = [];
  let full;
  try { full = parsePsdFull(ab); } catch { return list; }
  full.layers.forEach((L, index) => {
    const blocks = L.blocks || [];
    const blk = blocks.find(x => x.key === 'artb') || blocks.find(x => x.key === 'abdd') || blocks.find(x => x.key === 'artd');
    if (!blk) return;
    let m = null;
    try { m = parseAdditionalBlock(blk.key, u8.subarray(blk.dataOffset, blk.dataOffset + blk.dataLength)); } catch { m = null; }
    const d = m && m.desc;
    const rc = d && d.artboardRect;
    if (!rc) return;
    const c = d['Clr '] || {};
    list.push({
      index, key: blk.key,
      name: L.unicodeName || L.name || '画板',
      presetName: typeof d.artboardPresetName === 'string' ? d.artboardPresetName : '',
      rect: { x: +rc.Left || 0, y: +rc['Top '] || 0, w: (+rc.Rght || 0) - (+rc.Left || 0), h: (+rc.Btom || 0) - (+rc['Top '] || 0) },
      color: [Math.round(+c['Rd  '] || 0), Math.round(+c['Grn '] || 0), Math.round(+c['Bl  '] || 0)],
      bgType: Number.isFinite(+d.artboardBackgroundType) ? +d.artboardBackgroundType : 1,
    });
  });
  return list;
}


export function attachArtboards(doc, buffer) {
  for (const b of listArtboards(buffer)) {
    const L = doc.layers && doc.layers[b.index];
    if (L) L.artboard = { rect: { ...b.rect }, bgType: b.bgType, color: b.color.slice() };
  }
  return doc;
}

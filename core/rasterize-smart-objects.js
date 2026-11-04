import { parsePsdDocument, serializePsdDocument } from './psd-document.js';
import { pruneOrphanLinkedFiles } from './psd-layer-resources.js';
import { COLOR_CHANNELS, rowBytes } from './psd-image.js';

const PLACED = new Set(['SoLd', 'PlLd', 'plLd', 'SoLE']);
const SOURCE = new Set([...PLACED, 'FEid', 'FXid', 'FMsk', 'PxSD']);

function requireCachedPixels(layer, header) {
  const { left, top, right, bottom } = layer.bounds;
  const width = right - left, height = bottom - top;
  const fail = () => { throw new Error(`图层「${layer.unicodeName || layer.name}」缺少完整缓存像素，已取消导入并保留原文件`); };
  if (width < 0 || height < 0) fail();
  if (!width || !height) return;
  const colors = header.mode === 7 ? header.channels : COLOR_CHANNELS[header.mode];
  const rb = rowBytes(width, header.depth), total = rb * height;
  if (!colors || ![1, 8, 16, 32].includes(header.depth) || !Number.isSafeInteger(total)) fail();
  const ids = Array.from({ length: colors }, (_, id) => id);
  if (layer.channels.some(channel => channel.id === -1)) ids.push(-1);
  for (const id of ids) {
    const channels = layer.channels.filter(channel => channel.id === id);
    if (channels.length !== 1 || channels[0]._raw.length < 2) fail();
    const bytes = channels[0]._raw, view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const compression = view.getUint16(0);
    if (compression === 0) {
      if (bytes.length < 2 + total) fail();
    } else if (compression === 1) {
      const step = header.psb ? 4 : 2;
      let end = 2 + height * step;
      if (bytes.length < end) fail();
      for (let row = 0; row < height; row++) {
        const count = step === 4 ? view.getUint32(2 + row * step) : view.getUint16(2 + row * step);
        if (count < 2 * Math.ceil(rb / 128)) fail();
        end += count;
        if (end > bytes.length) fail();
      }
    } else if (compression === 2 || compression === 3) {
      // Validate the zlib envelope without inflating a potentially huge channel.
      if (bytes.length < 11 || (bytes[2] & 15) !== 8 || bytes[2] >> 4 > 7
        || ((bytes[2] << 8) + bytes[3]) % 31 || bytes[3] & 32) fail();
    } else fail();
  }
}

// Remove editable source metadata without decoding or recompressing cached pixel channels.
export function rasterizeSmartObjects(buffer) {
  const bytes = buffer instanceof ArrayBuffer ? buffer : buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  const doc = parsePsdDocument(bytes);
  if (!doc.layers.some(layer => layer.additionalBlocks.some(block => PLACED.has(block.key)))) return bytes;
  const src = new Uint8Array(bytes);
  for (const section of [doc.layerInfo, ...doc.globalAdditional.map(block => block.layerInfo)].filter(Boolean)) {
    if (Math.abs(section.countRaw) !== section.layers.length) throw new Error('图层记录不完整，无法安全保留缓存像素');
    for (const layer of section.layers) {
      if (layer.channels.some(channel => channel._raw.length !== channel.length)) throw new Error('图层缓存通道不完整，已取消导入');
      if (!layer.additionalBlocks.some(block => PLACED.has(block.key))) {
        layer._extraRaw = src.subarray(layer._off.extraStart, layer._off.extraEnd);
        continue;
      }
      requireCachedPixels(layer, doc.header);
      layer.additionalBlocks = layer.additionalBlocks.filter(block => !SOURCE.has(block.key));
      for (const block of layer.additionalBlocks) block.model = null;
      if (layer.mask) layer.mask._writeMode = 'raw';
      if (layer.blendingRanges) layer.blendingRanges._writeMode = 'raw';
    }
  }
  doc.colorModeData._writeMode = 'raw';
  doc.imageResources._writeMode = 'raw';
  if (doc.globalLayerMask) doc.globalLayerMask._writeMode = 'raw';
  doc.globalAdditional = doc.globalAdditional.filter(block => !SOURCE.has(block.key));
  for (const block of doc.globalAdditional) if (!block.layerInfo) block.model = null;
  return pruneOrphanLinkedFiles(serializePsdDocument(doc));
}

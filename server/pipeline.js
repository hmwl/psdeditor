import sharp from 'sharp';
import { compositeAll, regionizeDoc, SUPPORTED_BLEND_MODES, adjustmentRenderParams } from '../core/compose.js';
import { replacePsdCompositeImageStreaming, writeThumbnail } from '../core/psd-write.js';

export function collectCompatibilityWarnings(doc) {
  const warnings = [...(doc.warnings || [])];
  for (let index = 0; index < doc.layers.length; index++) {
    const layer = doc.layers[index];
    if (layer.hidden) continue;
    const name = `图层 ${index}「${layer.name || '(未命名)'}」`;
    const add = (code, message) => warnings.push({ code, layerIndex: index, layerName: layer.name || '', message });


    if (layer.adjustment && !adjustmentRenderParams(layer.adjustment))
      add('adjustment-layer', `${name} 包含${layer.adjustment.label}调整层；当前合成器无法重现该调整。`);
    if (layer.fill) add('fill-layer', `${name} 是${layer.fill.label}；服务端位图合成可能无法重现其参数化填充。`);
    if (layer.vectorMask) add('vector-mask', `${name} 含矢量蒙版；服务端预览只使用已栅格化的图层数据。`);
    if (layer.effects) add('layer-effects', `${name} 含图层样式；服务端位图合成不会重绘图层样式。`);
    if (!SUPPORTED_BLEND_MODES.includes(layer.blendMode))
      add('unsupported-blend-mode', `${name} 使用未实现的混合模式「${layer.blendMode}」，服务端按正常模式预览。`);
    if (layer.group && (layer.group.type === 1 || layer.group.type === 2)
        && ((layer.opacity ?? 255) !== 255 || layer.blendMode !== 'pass'))
      add('group-isolation', `${name} 使用组不透明度或组混合模式；服务端预览按子图层合成，位图输出可能与 Photoshop 不同。`);
  }
  return warnings;
}




export function warningMeta(warnings) {
  if (!warnings.length) return {};
  const kept = [];
  let budget = 6000;
  for (const w of warnings) {
    const escaped = JSON.stringify({ code: w.code, layerIndex: w.layerIndex, layerName: w.layerName, message: w.message })
      .replace(/[\u0080-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
    if (kept.length && escaped.length > budget) break;
    kept.push(w);
    budget -= escaped.length;
  }
  return { compatibilityWarningCount: warnings.length, compatibilityWarnings: kept };
}



export const STREAM_COMPOSITE_PIXELS = 180e6;
export const COMPOSITE_BAND_ROWS = 1024;


export function compositeBandRegion(baked, docW, docH, y0, bandH) {
  const shifted = regionizeDoc(baked, docW, docH, 0, y0, docW, bandH);
  if (!shifted) throw new Error('超大文档的区域合成失败（regionizeDoc 返回空）');
  const surf = compositeAll(shifted, docW, bandH, new Map());
  if (!surf?.data || surf.data.length < docW * bandH * 4) throw new Error('超大文档的区域合成失败（行带尺寸不符）');
  return surf.data;
}



export function sampleCompositeThumbnailRows(band, docW, y0, h, docH, tw, th, out, sampled) {
  for (let ty = 0; ty < th; ty++) {
    if (sampled[ty]) continue;
    const sy = Math.floor((ty + 0.5) * docH / th) - y0;
    if (sy < 0 || sy >= h) continue;
    sampled[ty] = 1;
    for (let tx = 0; tx < tw; tx++) {
      const sx = Math.min(docW - 1, Math.floor((tx + 0.5) * docW / tw));
      const si = (sy * docW + sx) * 4, di = (ty * tw + tx) * 3, a = band[si + 3] / 255;
      out[di] = Math.round(band[si] * a + 255 * (1 - a));
      out[di + 1] = Math.round(band[si + 1] * a + 255 * (1 - a));
      out[di + 2] = Math.round(band[si + 2] * a + 255 * (1 - a));
    }
  }
}










export async function streamLargeCompositeThumbnail(buf, { doc, docW, docH, replaceComposite = true, bandRows = COMPOSITE_BAND_ROWS } = {}) {
  const baked = doc;
  const k = Math.min(1, 160 / Math.max(docW, docH));
  const tw = Math.max(1, Math.round(docW * k)), th = Math.max(1, Math.round(docH * k));
  const thumb = new Uint8ClampedArray(tw * th * 3).fill(255);
  const sampled = new Uint8Array(th);
  const onBand = (y0, h, band) => sampleCompositeThumbnailRows(band, docW, y0, h, docH, tw, th, thumb, sampled);
  let out = buf;
  if (replaceComposite) {
    out = await replacePsdCompositeImageStreaming(out, async (y0, h) => compositeBandRegion(baked, docW, docH, y0, h), { bandRows, onBand });
  } else {
    for (let y0 = 0; y0 < docH; y0 += bandRows) {
      const h = Math.min(bandRows, docH - y0);
      onBand(y0, h, compositeBandRegion(baked, docW, docH, y0, h));
    }
  }
  let thumbnail = null;
  try {
    const jpeg = await sharp(Buffer.from(thumb.buffer, thumb.byteOffset, thumb.length), { raw: { width: tw, height: th, channels: 3 } })
      .jpeg({ quality: 80 }).toBuffer();
    if (out instanceof Uint8Array && out.byteOffset === 0 && out.byteLength === out.buffer.byteLength) out = out.buffer;
    out = writeThumbnail(out, new Uint8Array(jpeg.buffer, jpeg.byteOffset, jpeg.byteLength), tw, th);
    thumbnail = { width: tw, height: th };
  } catch {  }
  return { buffer: out, thumbnail };
}

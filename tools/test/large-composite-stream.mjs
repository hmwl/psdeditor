












import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { writePsd, replacePsdCompositeImage, replacePsdCompositeImageStreaming } from '../../core/psd-write.js';
import { writeLazyRasterPsd } from '../../core/psd-lazy-write.js';
import { decodeCompositeImage, readSections, rowBytes, byteTo16 } from '../../core/psd-image.js';
import { parsePsdRaster } from '../../core/psd-raster.js';
import { compositeAll } from '../../core/compose.js';
import { compositeBandRegion, sampleCompositeThumbnailRows, streamLargeCompositeThumbnail, STREAM_COMPOSITE_PIXELS } from '../../server/pipeline.js';

const ascii = s => Uint8Array.from([...s].map(c => c.charCodeAt(0) & 255));
const u16 = v => Uint8Array.from([(v >>> 8) & 255, v & 255]);
const u32 = v => Uint8Array.from([(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]);
const i16 = v => u16(v & 0xffff);
const cat = list => { let n = 0; for (const b of list) n += b.length; const o = new Uint8Array(n); let at = 0; for (const b of list) { o.set(b, at); at += b.length; } return o; };


function minimalPsd({ W, H, channels = 3, depth = 8, mode = 3, psb = false, count = 1, merged }) {
  const header = cat([ascii('8BPS'), u16(psb ? 2 : 1), new Uint8Array(6), u16(channels), u32(H), u32(W), u16(depth), u16(mode)]);
  const li = i16(count);
  const lmi = psb
    ? cat([u32(0), u32(li.length + 8), u32(0), li, u32(0)])
    : cat([u32(li.length + 8), u32(li.length), li, u32(0)]);
  return cat([header, u32(0), u32(0), lmi, merged]);
}

function rleMerged(planes, W, H, psb = false) {
  const step = psb ? 4 : 2, rows = [];
  for (const pl of planes) for (let y = 0; y < H; y++) rows.push(packRow(pl.subarray(y * W, y * W + W)));
  const table = new Uint8Array(planes.length * H * step), dv = new DataView(table.buffer);
  rows.forEach((r, i) => psb ? dv.setUint32(i * 4, r.length) : dv.setUint16(i * 2, r.length));
  return cat([u16(1), table, ...rows]);
}
function packRow(row) {
  const out = new Uint8Array(row.length + ((row.length + 127) >> 7) + 8);
  let i = 0, o = 0;
  while (i < row.length) {
    const v = row[i]; let n = 1;
    while (i + n < row.length && n < 128 && row[i + n] === v) n++;
    if (n >= 3) { out[o++] = 257 - n; out[o++] = v; i += n; continue; }
    const start = i; i += n;
    while (i < row.length && i - start < 128) { const m = (() => { const v2 = row[i]; let k = 1; while (i + k < row.length && k < 128 && row[i + k] === v2) k++; return k; })(); if (m >= 3 || i - start + m > 128) break; i += m; }
    const lit = i - start; out[o++] = lit - 1; out.set(row.subarray(start, i), o); o += lit;
  }
  return out.subarray(0, o);
}

const makeRow = (W, y) => {
  const row = new Uint8ClampedArray(W * 4);
  for (let x = 0; x < W; x++) {
    row[x * 4] = ((x >>> 5) + (y >>> 7)) & 255;
    row[x * 4 + 1] = (y >>> 3) & 255;
    row[x * 4 + 2] = (((x >>> 6) ^ (y >>> 6)) & 255);
    row[x * 4 + 3] = (x + y) % 256 < 128 ? 255 : 128;
  }
  return row;
};
const bandReaderOf = (W, H, calls = []) => async (y0, h) => {
  calls.push({ y0, h });
  const out = new Uint8ClampedArray(W * h * 4);
  for (let yy = 0; yy < h; yy++) out.set(makeRow(W, y0 + yy).subarray(0, W * 4), yy * W * 4);
  return out;
};
const fullRgba = (W, H) => {
  const out = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) out.set(makeRow(W, y), y * W * 4);
  return out;
};
const sectionBytes = (u8, from) => u8.length - from;


{
  const W = 97, H = 61;
  const layers = [
    { name: '底', bounds: { top: 0, left: 0, bottom: H, right: W }, rgba: fullRgba(W, H) },
    { name: '块', bounds: { top: 10, left: 12, bottom: 40, right: 50 }, rgba: new Uint8ClampedArray(30 * 38 * 4).fill(200) },
  ];
  layers[1].rgba.forEach((_, i) => { if (i % 4 === 3) layers[1].rgba[i] = 255; });
  const file = writePsd({ width: W, height: H, layers, composite: fullRgba(W, H) });
  const sec = readSections(file);
  assert.equal(sec.header.channels, 3);
  assert.equal(sec.header.width, W); assert.equal(sec.header.height, H);

  const calls = [];
  const streamed = await replacePsdCompositeImageStreaming(file, bandReaderOf(W, H, calls), { bandRows: 16 });
  const full = replacePsdCompositeImage(file, fullRgba(W, H));
  assert.equal(calls.length, Math.ceil(H / 16), '行带请求数 = ceil(H/带高)');
  assert.deepEqual(calls[calls.length - 1], { y0: 48, h: H - 48 }, '末带高度裁剪');
  assert.deepEqual(streamed, full, '流式与整幅 replacePsdCompositeImage 逐字节一致');

  const dec = decodeCompositeImage(streamed, null, null, { strict: true });
  assert.equal(dec.compression, 1, '8 位合并图层段 = RLE');
  assert.equal(dec.width, W); assert.equal(dec.height, H); assert.equal(dec.channels.length, 3);

  for (const [y, x] of [[0, 0], [17, 33], [H - 1, W - 1], [30, 96], [55, 5]]) {
    const want = makeRow(W, y), got = dec.channels;
    assert.equal(got[0][y * W + x], want[x * 4], `R@${x},${y}`);
    assert.equal(got[1][y * W + x], want[x * 4 + 1], `G@${x},${y}`);
    assert.equal(got[2][y * W + x], want[x * 4 + 2], `B@${x},${y}`);
  }

  const offNew = readSections(streamed).imageData.off, offOld = sec.imageData.off;
  assert.deepEqual(streamed.subarray(0, offNew), file.subarray(0, offOld), '前缀逐字节保留');
  assert.equal(sectionBytes(streamed, offNew), 2 + 3 * H * 2 + [...dec.channels].reduce((n, ch) => n + (ch._rowCounts || []).reduce((a, b) => a + b, 0), 0), '段长 = 标记+行长表+Σ行长');
  console.log('✓ 1. 小尺寸流式 ≡ 整幅（逐字节）/ RLE / 尺寸 / 前缀保留');
}


{
  const W = 33, H = 21;
  const old = minimalPsd({ W, H, channels: 4, count: -1, merged: rleMerged([new Uint8Array(W * H), new Uint8Array(W * H), new Uint8Array(W * H), new Uint8Array(W * H).fill(255)], W, H) });
  const out = await replacePsdCompositeImageStreaming(old, bandReaderOf(W, H), { bandRows: 8 });
  const dec = decodeCompositeImage(out, null, null, { strict: true });
  assert.equal(dec.channels.length, 4, '透明声明的合并段带 alpha 平面');
  for (const [y, x] of [[0, 0], [20, 32], [11, 17]]) {
    const want = makeRow(W, y);
    assert.equal(dec.byId[-1][y * W + x], want[x * 4 + 3], `A@${x},${y}`);
  }
  const full = replacePsdCompositeImage(old, fullRgba(W, H));
  assert.deepEqual(out, full, '透明路径流式 ≡ 整幅');
  console.log('✓ 2. 合并透明度 → alpha 平面按行带写入且 ≡ 整幅');
}


{
  const W = 24, H = 18, spot = new Uint8Array(W * H);
  for (let i = 0; i < spot.length; i++) spot[i] = (i * 7) & 255;
  const alpha = new Uint8Array(W * H).fill(255);
  const planes5 = [new Uint8Array(W * H), new Uint8Array(W * H), new Uint8Array(W * H), alpha, spot];
  const old = minimalPsd({ W, H, channels: 5, count: -1, merged: rleMerged(planes5, W, H) });

  const viaOld = await replacePsdCompositeImageStreaming(old, bandReaderOf(W, H), { bandRows: 5 });
  const dec = decodeCompositeImage(viaOld, null, null, { strict: true });
  assert.equal(dec.channels.length, 5, '附加通道保留');
  for (let i = 0; i < spot.length; i += 13) assert.equal(dec.byId[-2][i], spot[i], `专色@${i}`);

  const viaOpt = await replacePsdCompositeImageStreaming(old, bandReaderOf(W, H), { bandRows: 7, extraChannels: [spot] });
  assert.deepEqual(viaOpt, viaOld, 'extraChannels 与旧段按带解出同字节');
  const full = replacePsdCompositeImage(old, fullRgba(W, H));
  assert.deepEqual(viaOld, full, '附加通道路径流式 ≡ 整幅');

  const rawAll = new Uint8Array(rowBytes(W, 8) * H * 5);
  planes5.forEach((pl, c) => { for (let y = 0; y < H; y++) rawAll.set(pl.subarray(y * W, (y + 1) * W), (c * H + y) * W); });
  const zipOld = minimalPsd({ W, H, channels: 5, count: -1, merged: cat([u16(2), new Uint8Array(zlib.deflateSync(Buffer.from(rawAll)) )]) });
  await assert.rejects(() => replacePsdCompositeImageStreaming(zipOld, bandReaderOf(W, H), { bandRows: 5 }),
    /附加通道无法按行带流式解出/, 'ZIP 旧段附加通道必须显式拒绝');
  console.log('✓ 3. 附加通道按行带保留（旧段解 / extraChannels / ZIP 拒绝）');
}


{
  const W = 20, H = 14;
  const old = minimalPsd({ W, H, depth: 16, merged: cat([u16(0), new Uint8Array(rowBytes(W, 16) * H * 3)]) });
  const out = await replacePsdCompositeImageStreaming(old, bandReaderOf(W, H), { bandRows: 6 });
  const dec = decodeCompositeImage(out, null, null, { strict: true });
  assert.equal(dec.compression, 0, '16 位合并段 = RAW');
  assert.equal(dec.channels.length, 3);
  const want = makeRow(W, 9);
  assert.equal(dec.channels[1][9 * W + 7], byteTo16(want[7 * 4 + 1]), 'G 16 位映射 = PS 满量程');
  console.log('✓ 4. 16 位 RAW 选择与映射正确');
}


{
  const W = 16, H = 12;
  const old = minimalPsd({ W, H, mode: 1, channels: 1, merged: cat([u16(1), new Uint8Array(1 * H * 2), new Uint8Array(64)]) });
  const out = await replacePsdCompositeImageStreaming(old, bandReaderOf(W, H), { bandRows: 5 });
  const dec = decodeCompositeImage(out, null, null, { strict: true });
  assert.equal(dec.channels.length, 1);
  const want = makeRow(W, 3);
  assert.equal(dec.channels[0][3 * W + 5], Math.round(0.299 * want[20] + 0.587 * want[21] + 0.114 * want[22]), '灰度 = Rec.601 亮度');
  console.log('✓ 5. 灰度模式单通道亮度公式');
}


{
  const W = 160, H = 96;
  const base = fullRgba(W, H);
  const overlay = new Uint8ClampedArray(40 * 30 * 4);
  for (let i = 0; i < overlay.length; i += 4) { overlay[i] = 255; overlay[i + 3] = 180; }
  const layers = [{ name: '底', bounds: { top: 0, left: 0, bottom: H, right: W }, rgba: base },
                  { name: '块', bounds: { top: 20, left: 30, bottom: 50, right: 70 }, rgba: overlay, opacity: 200 }];
  const file = writePsd({ width: W, height: H, layers, composite: base });
  const doc = await parsePsdRaster(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), { strictChannels: false });
  const fullSurf = compositeAll(doc, W, H, new Map());
  for (const [y0, h] of [[0, 32], [32, 33], [65, H - 65]]) {
    const band = compositeBandRegion(doc, W, H, y0, h);
    assert.equal(band.length, W * h * 4);
    assert.deepEqual(band, fullSurf.data.subarray(y0 * W * 4, (y0 + h) * W * 4), `普通层行带 y0=${y0} ≡ 整幅`);
  }

  const gBase = fullRgba(80, 64);
  const gFile = await writeLazyRasterPsd({
    width: 80, height: 64, name: '底', readTile: async (x, y) => {
      const w = Math.min(256, 80 - x), h = Math.min(256, 64 - y);
      const d = new Uint8ClampedArray(w * h * 4);
      for (let yy = 0; yy < h; yy++) d.set(gBase.subarray(((y + yy) * 80 + x) * 4, ((y + yy) * 80 + x + w) * 4), yy * w * 4);
      return { x, y, width: w, height: h, data: d };
    },
    extraLayers: [
      { name: '组', groupType: 1, blendMode: 'pass', opacity: 200 },
      { name: '成员', bounds: { top: 8, left: 8, bottom: 38, right: 48 }, rgba: overlay, opacity: 220 },
      { name: '组尾', groupType: 3 },
    ],
  });
  const gDoc = await parsePsdRaster(gFile, { strictChannels: false });
  const gFull = compositeAll(gDoc, 80, 64, new Map());
  const gBand = compositeBandRegion(gDoc, 80, 64, 16, 24);
  assert.deepEqual(gBand, gFull.data.subarray(16 * 80 * 4, 40 * 80 * 4), '含组行带 ≡ 整幅（组不透明度/直通语义）');
  console.log('✓ 6. 区域合成行带 ≡ 整幅（普通层与含组文档）');
}


{
  const W = 640, H = 480, k = Math.min(1, 160 / Math.max(W, H));
  const tw = Math.max(1, Math.round(W * k)), th = Math.max(1, Math.round(H * k));
  assert.equal(tw, 160); assert.equal(th, 120);
  const thumb = new Uint8ClampedArray(tw * th * 3).fill(255), sampled = new Uint8Array(th);
  for (let y0 = 0; y0 < H; y0 += 128) {
    const h = Math.min(128, H - y0), band = new Uint8ClampedArray(W * h * 4);
    for (let yy = 0; yy < h; yy++) band.set(makeRow(W, y0 + yy), yy * W * 4);
    sampleCompositeThumbnailRows(band, W, y0, h, H, tw, th, thumb, sampled);
  }
  assert.ok(sampled.every(v => v === 1), '每个缩略图行都被采样');
  for (const ty of [0, 60, th - 1]) {
    const sy = Math.floor((ty + 0.5) * H / th), tx = 80;
    const sx = Math.min(W - 1, Math.floor((tx + 0.5) * W / tw));
    const want = makeRow(W, sy), a = want[sx * 4 + 3] / 255;
    assert.equal(thumb[(ty * tw + tx) * 3], Math.round(want[sx * 4] * a + 255 * (1 - a)), `缩略图 R@${tx},${ty}`);
  }

  const layers = [{ name: '底', bounds: { top: 0, left: 0, bottom: H, right: W }, rgba: fullRgba(W, H) }];
  const file = writePsd({ width: W, height: H, layers, composite: fullRgba(W, H) });
  const doc = await parsePsdRaster(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), { strictChannels: false });
  const r = await streamLargeCompositeThumbnail(file.buffer, { doc, docW: W, docH: H, replaceComposite: true, bandRows: 128 });
  const u8 = r.buffer instanceof Uint8Array ? r.buffer : new Uint8Array(r.buffer);
  assert.equal(r.thumbnail.width, tw); assert.equal(r.thumbnail.height, th);

  const sec = readSections(u8);
  let found = null;
  for (let p = sec.imageResources.off; p + 12 <= sec.imageResources.off + sec.imageResources.len;) {
    const dvv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    if (dvv.getUint32(p) !== 0x3842494d) break;
    const id = dvv.getUint16(p + 4); p += 6;
    const nameLen = u8[p]; p += 1 + nameLen; if ((1 + nameLen) % 2) p++;
    const len = dvv.getUint32(p); p += 4;
    if (id === 1036) found = { head: u8.subarray(p, p + 28), len };
    p += len + (len % 2);
  }
  assert.ok(found, '写出资源 1036');
  const hdv = new DataView(found.head.buffer, found.head.byteOffset, 28);
  assert.equal(hdv.getUint32(0), 1, 'format = kJpegRGB');
  assert.equal(hdv.getUint32(4), tw); assert.equal(hdv.getUint32(8), th);
  assert.equal(hdv.getUint32(20), found.len - 28, '压缩后大小 = JPEG 字节数');
  assert.equal(hdv.getUint16(24), 24); assert.equal(hdv.getUint16(26), 1);
  console.log('✓ 7. 缩略图行带抽样 = 合成图缩小版，1036 载荷结构正确');
}


{
  const W = 200, H = 132;
  const base = fullRgba(W, H);
  const buf = await writeLazyRasterPsd({
    width: W, height: H, name: '底', zipChannels: true,
    readTile: async (x, y) => {
      const w = Math.min(256, W - x), h = Math.min(256, H - y);
      const d = new Uint8ClampedArray(w * h * 4);
      for (let yy = 0; yy < h; yy++) d.set(base.subarray(((y + yy) * W + x) * 4, ((y + yy) * W + x + w) * 4), yy * w * 4);
      return { x, y, width: w, height: h, data: d };
    },
  });
  const before = decodeCompositeImage(buf, null, null, { strict: true });
  assert.equal(before.compression, 1, 'zipChannels 下合并段仍 RLE（整段单一流才合法）');
  const doc = await parsePsdRaster(buf, { strictChannels: false });
  const r = await streamLargeCompositeThumbnail(buf, { doc, docW: W, docH: H, replaceComposite: true, bandRows: 64 });
  const u8 = r.buffer instanceof Uint8Array ? r.buffer : new Uint8Array(r.buffer);
  const after = decodeCompositeImage(u8, null, null, { strict: true });
  assert.equal(after.compression, 1, '流式重写后合并段仍 RLE');
  for (const [y, x] of [[0, 0], [H - 1, W - 1], [70, 123]]) {
    const want = makeRow(W, y);
    assert.equal(after.channels[0][y * W + x], want[x * 4], `流式重写像素 R@${x},${y}`);
  }
  console.log('✓ 8. 底层 ZIP / 合并段 RLE 的选择在流式重写前后保持正确');
}


{
  const W = 16384, H = 12800;
  assert.ok(W * H > STREAM_COMPOSITE_PIXELS);
  const old = minimalPsd({ W, H, merged: cat([u16(1), new Uint8Array(3 * H * 2), new Uint8Array(64)]) });
  const calls = [];
  const t0 = Date.now();
  const out = await replacePsdCompositeImageStreaming(old, bandReaderOf(W, H, calls), { bandRows: 1024 });
  const ms = Date.now() - t0;
  assert.equal(calls.length, Math.ceil(H / 1024), '行带数 = ceil(H/带高)（从不请求整幅）');
  assert.deepEqual(calls[0], { y0: 0, h: 1024 });
  assert.deepEqual(calls[calls.length - 1], { y0: 12288, h: H - 12288 }, '末带 640 行');
  for (let i = 1; i < calls.length; i++) assert.equal(calls[i].y0, calls[i - 1].y0 + calls[i - 1].h, '行带连续且升序');
  const dec = decodeCompositeImage(out, null, null, { strict: true });
  assert.equal(dec.width, W); assert.equal(dec.height, H); assert.equal(dec.compression, 1);

  let checked = 0;
  for (let gy = 0; gy < 160; gy++) for (let gx = 0; gx < 160; gx++) {
    const y = Math.min(H - 1, Math.floor(gy * (H - 1) / 159)), x = Math.min(W - 1, Math.floor(gx * (W - 1) / 159));
    const want = makeRow(W, y);
    assert.equal(dec.channels[0][y * W + x], want[x * 4]);
    assert.equal(dec.channels[2][y * W + x], want[x * 4 + 2]);
    checked++;
  }
  assert.equal(checked, 25600);
  const sumCounts = [...dec.channels].reduce((n, ch) => n + ch._rowCounts.reduce((a, b) => a + b, 0), 0);
  assert.equal(out.length - readSections(out).imageData.off, 2 + 3 * H * 2 + sumCounts, '段长 = 标记 + 行长表 + Σ行长');
  assert.ok(out.length - readSections(out).imageData.off < W * H * 3 / 2, 'RLE 有效（段长 < 未压缩 RGB 的一半）');
  console.log(`✓ 9. 200MP 级（${W}×${H} = ${(W * H / 1e6).toFixed(1)}MP）：${calls.length} 个行带、25600 抽样点精确、合并段全分辨率（${(ms / 1000).toFixed(1)}s）`);
}


{
  const W = 10, H = 5;
  const old = minimalPsd({ W, H, merged: cat([u16(1), new Uint8Array(3 * H * 2)]) });
  await assert.rejects(() => replacePsdCompositeImageStreaming(old, async () => null), /尺寸不符/, '读取器返回空 → 明确报错');
  await assert.rejects(() => replacePsdCompositeImageStreaming(old, async (y0, h) => new Uint8ClampedArray(W * h * 3)), /尺寸不符/, '行长度不符 → 明确报错');
  const file = minimalPsd({ W, H, mode: 2, merged: cat([u16(0), new Uint8Array(16)]) });
  const same = await replacePsdCompositeImageStreaming(file, bandReaderOf(W, H));
  assert.deepEqual(same, file, 'Indexed 模式原样返回');
  console.log('✓ 10. 坏读取器/不支持模式的守卫');
}




console.log('\nlarge-composite-stream 全部通过');

import assert from 'node:assert/strict';
import { writeLazyRasterPsd } from '../../core/psd-lazy-write.js';
import { parsePsdRaster, readLazyLayerPixel, readLazyMaskRectRaw } from '../../core/psd-raster.js';
import { compressChannelBody } from '../../core/psd-image.js';
import { parsePsdFull } from '../../core/psd-parse.js';

const W = 512, H = 512;
const base = new Uint8ClampedArray(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const o = (y * W + x) * 4;
  base[o] = x & 255; base[o + 1] = y & 255; base[o + 2] = (x + y) & 255; base[o + 3] = 255;
}
const red = new Uint8ClampedArray(50 * 50 * 4);
for (let i = 0; i < red.length; i += 4) { red[i] = 255; red[i + 3] = 255; }
const green = { x: 300, y: 300, width: 100, height: 100, data: new Uint8ClampedArray(100 * 100 * 4) };
for (let i = 0; i < green.data.length; i += 4) { green.data[i + 1] = 255; green.data[i + 3] = 255; }

const redMask = new Uint8Array(50 * 50).fill(255);
for (let y = 0; y < 50; y++) for (let x = 25; x < 50; x++) redMask[y * 50 + x] = 0;

let readCalls = 0, maskReads = 0;
const buf = await writeLazyRasterPsd({
  width: W, height: H, name: '底图', psb: false,
  readTile: async (x, y) => {
    readCalls++;
    const w = Math.min(256, W - x), h = Math.min(256, H - y);
    const data = new Uint8ClampedArray(w * h * 4);
    for (let yy = 0; yy < h; yy++) data.set(base.subarray(((y + yy) * W + x) * 4, ((y + yy) * W + x + w) * 4), yy * w * 4);
    return { x, y, width: w, height: h, data };
  },
  mask: { top: 0, left: 0, bottom: H, right: W, defaultColor: 255, flags: 0, parameters: { userMaskDensity: 128 },
    readTile: (x, y, w = 256, h = 256) => {
      maskReads++;
      const data = new Uint8Array(w * h);
      for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++)
        if (x + xx >= W / 2 && x + xx < W && y + yy < H) data[yy * w + xx] = 0;
      return { x, y, width: w, height: h, data };
    } },
  opacity: 200, blend: 'mul ', fillOpacity: 230,
  extraLayers: [
    { name: '红色', rgba: red, bounds: { top: 100, left: 100, bottom: 150, right: 150 }, opacity: 180,
      mask: { top: 100, left: 100, bottom: 150, right: 150, defaultColor: 255, flags: 0, gray: redMask } },
    { name: '绿色', bounds: { top: 300, left: 300, bottom: 400, right: 400 }, hidden: true,
      readTile: async (x, y) => x <= 300 && x + 256 > 300 && y <= 300 && y + 256 > 300 ? green : null },
  ],
});

const parsed = parsePsdFull(buf);
assert.equal(parsed.header.width, W);
assert.equal(parsed.header.height, H);
assert.equal(parsed.layers.length, 3, '底层 + 普通附加层 + 流式附加层');
assert.ok(readCalls > 0);
const nm = l => l.unicodeName || l.name;
const baseLayer = parsed.layers.find(l => nm(l) === '底图');
const redLayer = parsed.layers.find(l => nm(l) === '红色');
const greenLayer = parsed.layers.find(l => nm(l) === '绿色');
assert.ok(baseLayer && redLayer && greenLayer, parsed.layers.map(nm).join(','));
assert.deepEqual(baseLayer.bounds, { top: 0, left: 0, bottom: H, right: W });
assert.deepEqual(redLayer.bounds, { top: 100, left: 100, bottom: 150, right: 150 });
assert.deepEqual(greenLayer.bounds, { top: 300, left: 300, bottom: 400, right: 400 });
assert.equal(baseLayer.opacity, 200);
assert.equal(redLayer.opacity, 180);
assert.ok(greenLayer.flags & 2, '隐藏附加层要保留 hidden 标记');
const chSum = l => (l.channelLengths || []).reduce((a, b) => a + b, 0);
assert.ok(chSum(baseLayer) > 0);
assert.ok(chSum(redLayer) > 0);
assert.ok(chSum(greenLayer) > 0, '偏移流式层的通道不能是空的');
assert.ok(maskReads > 0, '底层蒙版应按块流式读取');
assert.equal((baseLayer.channelLengths || []).length, 5, '带蒙版的层应有 5 个通道');
assert.ok((redLayer.channelLengths || []).length === 5, '附加层蒙版也要写通道');
assert.deepEqual(baseLayer.mask && { top: baseLayer.mask.top, left: baseLayer.mask.left, bottom: baseLayer.mask.bottom, right: baseLayer.mask.right },
  { top: 0, left: 0, bottom: H, right: W });
assert.deepEqual(redLayer.mask && { top: redLayer.mask.top, left: redLayer.mask.left, bottom: redLayer.mask.bottom, right: redLayer.mask.right },
  { top: 100, left: 100, bottom: 150, right: 150 });
assert.equal(baseLayer.mask.density, 128);

const maskBytes = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
const fake = { bytes: maskBytes, width: 4, height: 4, depth: 8, bps: 1, comp: 0, dataOffset: 0, rowBytes: 4, rows: new Map(), psb: false };
const fakeLayer = { mask: { width: 4, height: 4, lazyChannel: -2, defaultColor: 9 }, lazyChannels: { '-2': fake } };
assert.deepEqual([...readLazyMaskRectRaw(fakeLayer, 0, 0, 2, 2)], [1, 2, 5, 6]);
assert.deepEqual([...readLazyMaskRectRaw(fakeLayer, 3, 2, 3, 3)], [12, 9, 9, 16, 9, 9, 9, 9, 9], '越界取默认色');
const edit = new Uint8Array(256 * 256).fill(7); edit[1 * 256 + 1] = 42;
fakeLayer.lazyMaskEdits = { uniform: null, tiles: new Map([['0:0', edit]]) };
assert.equal(readLazyMaskRectRaw(fakeLayer, 1, 1, 1, 1)[0], 42, '编辑瓦片优先于原通道');
fakeLayer.lazyMaskEdits = { uniform: 3, tiles: new Map() };
assert.equal(readLazyMaskRectRaw(fakeLayer, 2, 2, 1, 1)[0], 3, 'uniform 覆盖原通道');


{
  const zW = 256, zH = 256, z = new Uint8ClampedArray(zW * zH * 4);
  for (let y = 0; y < zH; y++) for (let x = 0; x < zW; x++) {
    const o = (y * zW + x) * 4;
    z[o] = (x * 3 + y) & 255; z[o + 1] = (y * 5 + (x >> 2)) & 255; z[o + 2] = (x ^ y) & 255; z[o + 3] = 255;
  }
  const zipped = await writeLazyRasterPsd({ width: zW, height: zH, name: 'ZIP', zipChannels: true,
    readTile: (x, y) => ({ x, y, width: zW, height: zH, data: z }) });
  const zb = new Uint8Array(zipped);
  const zp = parsePsdFull(zb), zl = zp.layers[0];
  assert.equal(zl.channelLengths.length, 4);
  let at = zl.chDataStart;
  for (const len of zl.channelLengths) {
    assert.equal((zb[at] << 8) | zb[at + 1], 2, '底层颜色通道应写 ZIP（compression=2）');
    at += len;
  }
  const zr = await parsePsdRaster(zb);
  assert.deepEqual(zr.layers[0].rgba, z, 'ZIP 通道解码后应逐字节还原');
  const imageOff = zp.sections.imageData?.off ?? zp.sections.imageDataOff;
  if (imageOff != null) assert.equal((zb[imageOff] << 8) | zb[imageOff + 1], 1, '合成图段保持 RLE 的单一压缩头');
}

{
  const ebuf = await writeLazyRasterPsd({ width: 64, height: 48, name: 'EBase',
    readTile: (x, y) => ({ x, y, width: 64, height: 48, data: new Uint8ClampedArray(64 * 48 * 4).fill(255) }),
    extraLayers: [{ name: 'Empty Full', bounds: { top: 0, left: 0, bottom: 48, right: 64 }, empty: true }] });
  const ep = parsePsdFull(ebuf), el = ep.layers.find(l => nm(l) === 'Empty Full');
  assert.ok(el, '空层记录应存在');
  assert.deepEqual(el.bounds, { top: 0, left: 0, bottom: 48, right: 64 }, '空层应是画布大小');
  assert.ok(el.channelLengths.every(n => n > 2), '空层要有真实的全 0 通道，不能是 0×0 空记录');
  const er = await parsePsdRaster(ebuf), elr = er.layers.find(l => l.name === 'Empty Full');
  assert.ok(elr?.rgba && elr.rgba.every(v => v === 0), '空层像素应全透明');
}

{
  const zw = 64, zh = 64, zdata = new Uint8ClampedArray(zw * zh * 4);
  for (let i = 0; i < zdata.length; i += 4) { zdata[i] = 255; zdata[i + 3] = 255; }
  const zout = await writeLazyRasterPsd({ width: zw, height: zh, name: 'SmallZIP', zipChannels: true,
    readTile: (x, y) => ({ x, y, width: zw, height: zh, data: zdata }) });
  const zb = new Uint8Array(zout), rec = parsePsdFull(zb).layers[0];
  const chans = []; let at = rec.chDataStart;
  for (const [k, id] of [-1, 0, 1, 2].entries()) {
    const len = rec.channelLengths[k];
    chans.push({ id, view: zb.subarray(at, at + len), w: zw, h: zh });
    at += len;
  }
  const fake = { lazyCompressedChannels: chans, lazyCompressedDepth: 8, lazyCompressedPsb: false, width: zw, height: zh };
  assert.deepEqual(readLazyLayerPixel(fake, 10, 10, 3), [255, 0, 0, 255], 'ZIP 压缩通道的同步单点读取应还原像素');
}

{
  const mw = 64, mh = 48, mask = new Uint8Array(mw * mh);
  for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) mask[y * mw + x] = x < mw / 2 ? 255 : 0;
  const mbuf = await writeLazyRasterPsd({ width: mw, height: mh, name: 'MaskZ', zipChannels: true,
    readTile: (x, y) => ({ x, y, width: mw, height: mh, data: new Uint8ClampedArray(mw * mh * 4).fill(255) }),
    mask: { top: 0, left: 0, bottom: mh, right: mw, gray: mask, defaultColor: 255, flags: 0 } });
  const mb = new Uint8Array(mbuf), mr = parsePsdFull(mb).layers[0];
  const mch = []; let mo = mr.chDataStart;
  for (const [k, id] of [-1, 0, 1, 2, -2].entries()) {
    const len = mr.channelLengths[k];
    mch.push({ id, view: mb.subarray(mo, mo + len), w: mw, h: mh });
    mo += len;
  }
  const mlayer = { lazyCompressedChannels: mch, lazyCompressedDepth: 8, lazyCompressedPsb: false,
    width: mw, height: mh, mask: { width: mw, height: mh, top: 0, left: 0, lazyChannel: -2, defaultColor: 255 } };
  assert.deepEqual([...readLazyMaskRectRaw(mlayer, 0, 0, 64, 1)], [...mask.subarray(0, 64)], 'ZIP 层蒙版同步读取');
}

{
  const w = 8, h = 4, planes = { '-1': 255, 0: 255, 1: 0, 2: 0 }, chans = [];
  for (const [id, value] of Object.entries(planes)) {
    const body = compressChannelBody({ raw: new Uint8Array(w * h).fill(value), width: w, rows: h, depth: 8, compression: 3 });
    const view = new Uint8Array(2 + body.length); view[1] = 3; view.set(body, 2);
    chans.push({ id: +id, view, w, h });
  }
  const layer = { lazyCompressedChannels: chans, lazyCompressedDepth: 8, lazyCompressedPsb: false, width: w, height: h };
  assert.deepEqual(readLazyLayerPixel(layer, 3, 2, 3), [255, 0, 0, 255], 'ZIP+prediction 单点读取');
  assert.deepEqual(readLazyLayerPixel(layer, 7, 3, 3), [255, 0, 0, 255], 'ZIP+prediction 末行读取');
  assert.deepEqual(readLazyLayerPixel(layer, 0, 0, 3), [255, 0, 0, 255], 'ZIP+prediction 回退读取');
}

{
  const bw = 4096, bh = 4096;
  const bbuf = await writeLazyRasterPsd({ width: bw, height: bh, name: 'EBase', zipChannels: true,
    readTile: async () => null,
    extraLayers: [{ name: 'Big Empty', bounds: { top: 0, left: 0, bottom: bh, right: bw }, empty: true }] });
  const bb = new Uint8Array(bbuf), bp = parsePsdFull(bb), el = bp.layers.find(l => nm(l) === 'Big Empty');
  let eo = el.chDataStart;
  for (const n of el.channelLengths) { assert.equal((bb[eo] << 8) | bb[eo + 1], 2, '大空层通道应使用 ZIP'); eo += n; }
  assert.ok(el.channelLengths.every(n => n < 50000), `大空层 ZIP 通道应远小于 1MB（实际 ${el.channelLengths}）`);
  assert.deepEqual(el.bounds, { top: 0, left: 0, bottom: bh, right: bw });
}

{
  const w = 4, h = 2;
  const mkLayer = (depth, planes) => {
    const chans = [];
    for (const [id, bytes] of Object.entries(planes)) {
      const body = compressChannelBody({ raw: bytes, width: w, rows: h, depth, compression: 3 });
      const view = new Uint8Array(2 + body.length); view[1] = 3; view.set(body, 2);
      chans.push({ id: +id, view, w, h });
    }
    return { lazyCompressedChannels: chans, lazyCompressedDepth: depth, lazyCompressedPsb: false, width: w, height: h };
  };
  const be16 = values => { const b = new Uint8Array(values.length * 2); values.forEach((v, i) => { b[i * 2] = v >>> 8; b[i * 2 + 1] = v & 255; }); return b; };
  const a16 = new Uint8Array(w * h * 2).fill(255), r16 = be16([0, 65535, 0, 65535, 65535, 0, 65535, 0]);
  const z16 = new Uint8Array(w * h * 2);
  const l16 = mkLayer(16, { '-1': a16, 0: r16, 1: z16, 2: z16 });
  assert.equal(Math.round(readLazyLayerPixel(l16, 1, 0, 3)[0]), 255, '16 位 ZIP prediction 高值');
  assert.equal(Math.round(readLazyLayerPixel(l16, 0, 0, 3)[0]), 0, '16 位 ZIP prediction 低值');
  const f32 = values => { const b = new Uint8Array(values.length * 4), dv = new DataView(b.buffer); values.forEach((v, i) => dv.setFloat32(i * 4, v, false)); return b; };
  const a32 = f32(new Array(w * h).fill(1)), r32 = f32([1, .5, 0, 1, .25, .75, 1, 0]), z32 = new Uint8Array(w * h * 4);
  const l32 = mkLayer(32, { '-1': a32, 0: r32, 1: z32, 2: z32 });
  assert.equal(Math.round(readLazyLayerPixel(l32, 1, 0, 3)[0] * 2) / 2, 127.5, '32 位 ZIP prediction 半值');
  assert.equal(Math.round(readLazyLayerPixel(l32, 0, 0, 3)[0]), 255, '32 位 ZIP prediction 满值');
}
console.log('✓ 惰性 PSD 写回：底层属性、普通附加层、偏移流式附加层、隐藏标记与蒙版通道；ZIP 底层通道；画布尺寸空层；ZIP 同步读取/蒙版/预测；大空层 ZIP；16/32 位预测');

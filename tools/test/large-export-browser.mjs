
import assert from 'node:assert/strict';
import { loadPlaywright, WEBGPU_ARGS } from './pw.mjs';
import { largeZipFixture } from './large-zip-fixture.mjs';

const PW = await loadPlaywright();
if (!PW) throw new Error('Playwright required');
const buf = await largeZipFixture(9390, 8000, { compression: 'rle' });
const browser = await PW.chromium.launch({
  executablePath: process.env.CHROMIUM || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: WEBGPU_ARGS,
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + (e.stack || e.message).split('\n')[0]));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text().slice(0, 200)); });
  await page.goto(`http://127.0.0.1:${process.argv[2] || 8787}/editor`);
  await page.waitForFunction(() => window.__psd_editor?.paint, null, { timeout: 60000 });
  await page.setInputFiles('#file', { name: 'large-187.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: buf });
  await page.waitForFunction(() => {
    const l = window.__psd_editor.state.doc?.layers?.[0];
    return l && (l.lazyChannels || l.rgba);
  }, null, { timeout: 180000 });
  await page.waitForTimeout(700);

  const out = await page.evaluate(async () => {
    const A = window.__psd_editor, M = await import('/editor/app/48-info-export.js'), L = A.state.doc.layers[0];
    const TE = await import('/core/tiff-encode.js'), TD = await import('/core/formats/tiff-decode.js');
    const sw = 257, sh = 193;
    const small = new Uint8ClampedArray(sw * sh * 4);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      const o = (y * sw + x) * 4;
      small[o] = Math.round(x * 255 / (sw - 1)); small[o + 1] = Math.round(y * 255 / (sh - 1)); small[o + 2] = 77; small[o + 3] = (x + y) % 2 ? 255 : 128;
    }
    const ts = performance.now();
    const smallBlob = await TE.encodeTiffStreaming({ width: sw, height: sh, rowsPerStrip: 64,
      readRows: (y, rows) => small.subarray(y * sw * 4, (y + rows) * sw * 4) });
    const inflate = async u8 => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
    const smallImg = await TD.decodeTIFF(new Uint8Array(await smallBlob.arrayBuffer()), { inflate });
    const sp = (x, y) => [...smallImg.rgba.subarray((y * sw + x) * 4, (y * sw + x) * 4 + 4)];
    const tiffSmall = { ms: Math.round(performance.now() - ts), w: smallImg.width, h: smallImg.height, p00: sp(0, 0), p11: sp(sw - 1, 0), pm: sp(128, 96) };
    const tw = performance.now();
    const webp = await M.writeLazyCanvas(L, 0, null, 'image/webp', 90, null, null);
    const webpMs = Math.round(performance.now() - tw);
    const tp = performance.now();
    const pdf = await M.writeLazyPdf(L, 0, null, 90, null, null);
    const pdfMs = Math.round(performance.now() - tp);
    const bytes = new Uint8Array(await pdf.blob.arrayBuffer());
    const text = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 200000)));
    const tt = performance.now();
    const tiff = await M.writeLazyTiff(L, 0, null, null, null);
    const tbytes = new Uint8Array(await tiff.blob.arrayBuffer());
    const dv = new DataView(tbytes.buffer), u16 = o => dv.getUint16(o, tbytes[0] === 0x49), u32 = o => dv.getUint32(o, tbytes[0] === 0x49);
    const ifd = u32(4), n = u16(ifd), tags = {};
    for (let i = 0; i < n; i++) {
      const e = ifd + 2 + i * 12, tag = u16(e), type = u16(e + 2), cnt = u32(e + 4);
      const vo = (type === 3 && cnt === 1) ? e + 8 : (cnt * ({ 3: 2, 4: 4 }[type] || 1) <= 4 ? e + 8 : u32(e + 8));
      tags[tag] = { type, cnt, vo };
    }
    const val = tag => { const t = tags[tag]; if (!t) return null; const out = []; for (let i = 0; i < t.cnt; i++) out.push(t.type === 3 ? u16(t.vo + i * 2) : u32(t.vo + i * 4)); return out; };
    const tiffHuge = { ms: Math.round(performance.now() - tt), bytes: tbytes.length, w: val(256), h: val(257), comp: val(259),
      spp: val(277), extra: val(338), bps: val(258), strips: val(273)?.length };
    return {
      tiffSmall, webpMs, webpBytes: webp.blob.size, w: A.state.docW, h: A.state.docH,
      pdfMs, pdfBytes: bytes.length, pdfHead: String.fromCharCode(...bytes.subarray(0, 8)),
      pdfPage: pdf.page, pdfDct: text.includes('/DCTDecode'), pdfW: text.includes('/Width 9390'),
      pdfH: text.includes('/Height 8000'), tiffHuge, err: document.querySelector('#err')?.textContent || '',
    };
  });
  console.log(JSON.stringify(out));
  assert.equal(out.tiffSmall.w, 257);
  assert.equal(out.tiffSmall.h, 193);
  assert.ok(Math.abs(out.tiffSmall.p00[0] - 0) <= 1 && Math.abs(out.tiffSmall.p00[2] - 77) <= 1);
  assert.ok(Math.abs(out.tiffSmall.p11[0] - 255) <= 1 && Math.abs(out.tiffSmall.p11[2] - 77) <= 1);
  assert.ok(Math.abs(out.tiffSmall.pm[0] - 128) <= 2 && Math.abs(out.tiffSmall.pm[1] - 128) <= 2);
  assert.deepEqual(out.tiffHuge.w, [9390]);
  assert.deepEqual(out.tiffHuge.h, [8000]);
  assert.deepEqual(out.tiffHuge.comp, [8]);
  assert.deepEqual(out.tiffHuge.spp, [4]);
  assert.deepEqual(out.tiffHuge.extra, [2]);
  assert.deepEqual(out.tiffHuge.bps, [8, 8, 8, 8]);
  assert.equal(out.tiffHuge.strips, 32);
  assert.ok(out.tiffHuge.bytes > 1000);
  assert.equal(out.w, 9390);
  assert.equal(out.h, 8000);
  assert.ok(out.webpBytes > 1000);
  assert.equal(out.pdfHead, '%PDF-1.4');
  assert.ok(out.pdfBytes > 1000);
  assert.ok(out.pdfPage.w <= 14400 && out.pdfPage.h <= 14400);
  assert.equal(out.pdfDct, true);
  assert.equal(out.pdfW, true);
  assert.equal(out.pdfH, true);
  assert.equal(out.err, '');

  assert.deepEqual(errors, []);
  console.log('✓ 75MP WebP / TIFF 与 JPEG→PDF 导出尺寸/页面均正确');
} finally {
  await browser.close();
}

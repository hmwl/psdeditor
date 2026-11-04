
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { loadPlaywright, WEBGPU_ARGS } from './pw.mjs';
import { createJpegEncoder } from '../../core/jpeg-encode.js';

const W = 9000, H = 8000;
const enc = createJpegEncoder({ width: W, height: H, quality: 90 });
const row = new Uint8Array(W * 8 * 4);
for (let y = 0; y < H; y += 8) {
  for (let r = 0; r < 8; r++) {
    for (let x = 0; x < W; x++) {
      const o = (r * W + x) * 4;
      if (x < W / 2) { row[o] = 255; row[o + 1] = 0; row[o + 2] = 0; }
      else { row[o] = 0; row[o + 1] = 0; row[o + 2] = 255; }
      row[o + 3] = 255;
    }
  }
  enc.writeRows(row, 8);
}
const jpg = new Uint8Array(await enc.finish().arrayBuffer());

const PW = await loadPlaywright();
if (!PW) throw new Error('Playwright required');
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
  await page.setInputFiles('#file', { name: 'cmyk.jpg', mimeType: 'image/jpeg', buffer: Buffer.from(jpg) });
  await page.waitForFunction(() => { const l = window.__psd_editor.state.doc?.layers?.[0]; return l && l.width > 1; }, null, { timeout: 180000 });
  await page.waitForFunction(() => window.__psd_editor.actions.enabled('layer.new'), null, { timeout: 120000 });
  await page.waitForTimeout(300);

  const out = await page.evaluate(async () => {
    const A = window.__psd_editor, X = await import('/editor/app/48-info-export.js');
    document.querySelector('#modeSel').value = 'cmyk';
    const runOne = async (format) => {
      document.querySelector('#modeSel').value = 'cmyk';
      const blobs = [], orig = URL.createObjectURL;
      URL.createObjectURL = b => { try { if (b instanceof Blob) blobs.push(b); } catch {} return orig(b); };
      let ok = false, err = '';
      try { ok = await X.runExport('cmyk-test', { format }); }
      catch (e) { err = String(e.message || e); }
      finally { URL.createObjectURL = orig; }
      const blob = blobs.filter(b => b.size > 100).sort((a, b) => b.size - a.size)[0] || blobs[0];
      let b64 = '';
      if (blob) {
        const u8 = new Uint8Array(await blob.arrayBuffer());
        let s = '';
        for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000));
        b64 = btoa(s);
      }
      return { ok, bytes: blob?.size || 0, type: blob?.type || '', b64, err: err || document.querySelector('#err')?.textContent || '',
        info: document.querySelector('#info')?.textContent || '' };
    };
    const simple = await runOne('tiff');
    const simpleJpg = await runOne('jpg');
    const simplePdf = await runOne('pdf');
    const added = await A.actions.run('layer.adjust.invert');
    await new Promise(r => setTimeout(r, 800));
    const complex = await runOne('tiff');
    const complexJpg = await runOne('jpg');
    return { simple, simpleJpg, simplePdf, complex, complexJpg, added,
      layers: A.state.doc.layers.map(l => [l.name, l.adjustment?.kind || null, !!l.lazyRasterSource, !!l.lazyRasterFile, !!l.lazyImage, !!l.lazyChannels]),
      mode: document.querySelector('#modeSel').value };
  });
  const inspect = (part, ext = 'tif') => {
    assert.equal(part.ok, true, part.err);
    assert.ok(part.bytes > 1000, '应生成 TIFF');
    assert.equal(part.type, ext === 'jpg' ? 'image/jpeg' : 'image/tiff');
    const file = `/tmp/psd_editor-cmyk-${Math.random().toString(36).slice(2)}.${ext}`;
    writeFileSync(file, Buffer.from(part.b64, 'base64'));
    const meta = execFileSync('magick', ['identify', '-format', '%[colorspace] %wx%h', file], { encoding: 'utf8' }).trim();
    const px = execFileSync('magick', [file, '-colorspace', 'sRGB', '-format', '%[pixel:p{2250,4000}] | %[pixel:p{6750,4000}]', 'info:'], { encoding: 'utf8' }).trim();
    assert.match(meta, /CMYK/i, 'TIFF 必须是 CMYK 色彩空间');
    assert.match(meta, /9000x8000/, '尺寸应保持原始大小');
    const [left, right] = px.split('|').map(s => s.trim());
    const nums = s => { const m = s.match(/\(([^)]+)\)/); return m ? m[1].split(',').slice(0, 3).map(v => parseFloat(v)) : []; };
    return { meta, px, L: nums(left), R: nums(right), bytes: part.bytes, info: part.info };
  };
  const simple = inspect(out.simple);
  const simpleJpg = inspect(out.simpleJpg, 'jpg');
  console.log(JSON.stringify({ simple, simpleJpg, added: out.added }));
  assert.ok(simple.L.length === 3 && simple.L[0] > 200 && simple.L[1] < 60 && simple.L[2] < 60, `左半应仍为红色：${simple.px}`);
  assert.ok(simple.R.length === 3 && simple.R[0] < 60 && simple.R[1] < 60 && simple.R[2] > 200, `右半应仍为蓝色：${simple.px}`);
  assert.equal(out.simple.err, '');
  assert.ok(simpleJpg.L.length === 3 && simpleJpg.L[0] > 170 && simpleJpg.L[1] < 90 && simpleJpg.L[2] < 90, `CMYK JPEG 左半应仍为红色：${simpleJpg.px}`);
  assert.ok(simpleJpg.R.length === 3 && simpleJpg.R[0] < 90 && simpleJpg.R[1] < 90 && simpleJpg.R[2] > 170, `CMYK JPEG 右半应仍为蓝色：${simpleJpg.px}`);
  assert.equal(out.simpleJpg.err, '');

  assert.equal(out.simplePdf.ok, true, out.simplePdf.err);
  assert.equal(out.simplePdf.type, 'application/pdf');
  const pdf = Buffer.from(out.simplePdf.b64, 'base64');
  const pdfTxt = pdf.toString('latin1');
  assert.ok(pdfTxt.includes('/DeviceCMYK') && pdfTxt.includes('/DCTDecode'), 'PDF 图片 XObject 应为 DeviceCMYK');
  const st = pdfTxt.indexOf('stream\n', pdfTxt.indexOf('/DCTDecode')) + 7;
  const en = pdfTxt.indexOf('\nendstream', st);
  assert.ok(st > 7 && en > st, 'PDF 内应嵌入 JPEG 流');
  const pdfJpg = `/tmp/psd_editor-cmyk-pdf-${Math.random().toString(36).slice(2)}.jpg`;
  writeFileSync(pdfJpg, pdf.subarray(st, en));
  const pdfMeta = execFileSync('magick', ['identify', '-format', '%[colorspace] %wx%h', pdfJpg], { encoding: 'utf8' }).trim();
  const pdfPx = execFileSync('magick', [pdfJpg, '-colorspace', 'sRGB', '-format', '%[pixel:p{2250,4000}] | %[pixel:p{6750,4000}]', 'info:'], { encoding: 'utf8' }).trim();
  assert.match(pdfMeta, /CMYK/i); assert.match(pdfMeta, /9000x8000/);
  const [pl, pr] = pdfPx.split('|').map(s => s.trim());
  const pn = s => { const m = s.match(/\(([^)]+)\)/); return m ? m[1].split(',').slice(0, 3).map(Number) : []; };
  assert.ok(pn(pl)[0] > 170 && pn(pl)[1] < 90 && pn(pr)[0] < 90 && pn(pr)[2] > 170, `PDF 内 CMYK JPEG 左红右蓝：${pdfPx}`);
  assert.equal(out.simplePdf.err, '');
  const complex = inspect(out.complex);
  const complexJpg = inspect(out.complexJpg, 'jpg');
  console.log(JSON.stringify({ complex, complexJpg }));
  assert.equal(out.added, true);
  assert.ok(complex.L.length === 3 && complex.L[0] < 80 && complex.L[1] > 190 && complex.L[2] > 190, `反相后左半应为青色：${complex.px}`);
  assert.ok(complex.R.length === 3 && complex.R[0] > 190 && complex.R[1] > 190 && complex.R[2] < 80, `反相后右半应为黄色：${complex.px}`);
  assert.equal(out.complex.err, '');
  assert.ok(complexJpg.L.length === 3 && complexJpg.L[0] < 100 && complexJpg.L[1] > 160 && complexJpg.L[2] > 160, `CMYK JPEG 反相后左半应为青色：${complexJpg.px}`);
  assert.ok(complexJpg.R.length === 3 && complexJpg.R[0] > 160 && complexJpg.R[1] > 160 && complexJpg.R[2] < 100, `CMYK JPEG 反相后右半应为黄色：${complexJpg.px}`);
  assert.equal(out.complexJpg.err, '');
  assert.deepEqual(errors, []);
  console.log('✓ 72MP RGB JPG 按行带导出为 4 通道 CMYK TIFF/JPEG/PDF，颜色与尺寸正确');
} finally {
  await browser.close();
}

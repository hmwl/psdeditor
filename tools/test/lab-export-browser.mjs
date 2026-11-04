import { fileURLToPath } from 'node:url';

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadPlaywright, WEBGPU_ARGS } from './pw.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const buf = fs.readFileSync(path.join(ROOT, 'corpus/real/probe-lab-ramps.psd'));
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
  await page.setInputFiles('#file', { name: 'lab-export.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: buf });
  await page.waitForFunction(() => {
    const d = window.__psd_editor.state.doc;
    return d && d.mode === 9 && d.layers?.[0]?.nativePlanes;
  }, null, { timeout: 60000 });
  const out = await page.evaluate(async () => {
    const A = window.__psd_editor, X = await import('/editor/app/48-info-export.js');
    const blobs = [], orig = URL.createObjectURL;
    URL.createObjectURL = b => { try { if (b instanceof Blob) blobs.push(b); } catch {} return orig(b); };
    try { await X.quickExportPng(); } finally { URL.createObjectURL = orig; }
    const blob = blobs.sort((a, b) => b.size - a.size)[0];
    if (!blob) return { err: 'no blob' };
    const W = A.state.docW, H = A.state.docH;
    const bm = await createImageBitmap(blob, { resizeWidth: W, resizeHeight: H });
    const cv = new OffscreenCanvas(W, H), g = cv.getContext('2d');
    g.drawImage(bm, 0, 0);
    const data = g.getImageData(0, 0, W, H).data;
    const px = (x, y) => [...data.slice((y * W + x) * 4, (y * W + x) * 4 + 3)];
    return { W, H, samples: [[0, 0], [100, 80], [200, 80], [255, 159], [10, 150]].map(([x, y]) => px(x, y)) };
  });
  console.log(JSON.stringify(out));
  assert.equal(out.W, 260);
  assert.equal(out.H, 160);
  const want = [[255, 255, 255], [255, 250, 179], [255, 243, 71], [39, 28, 26], [250, 250, 250]];
  out.samples.forEach((got, i) => {
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(got[c] - want[i][c]) <= 2, `导出采样 ${i} 通道 ${c}: ${got[c]} vs PS ${want[i][c]}`);
  });
  assert.deepEqual(errors, [], '不应有页面错误');
  console.log('✓ Lab 导出 PNG 与 PS 基线一致（5 个采样点）');
} finally {
  await browser.close();
}

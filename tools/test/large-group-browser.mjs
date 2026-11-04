
import assert from 'node:assert/strict';
import { loadPlaywright, WEBGPU_ARGS } from './pw.mjs';
import { largeZipFixture } from './large-zip-fixture.mjs';

const psd = await largeZipFixture(9000, 8000, { compression: 'rle' });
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
  await page.setInputFiles('#file', { name: 'large-group.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: Buffer.from(psd) });
  await page.waitForFunction(() => { const l = window.__psd_editor.state.doc?.layers?.[0]; return l && l.width > 1; }, null, { timeout: 180000 });
  await page.waitForFunction(() => window.__psd_editor.actions.enabled('layer.new'), null, { timeout: 120000 });
  await page.waitForTimeout(300);

  const out = await page.evaluate(async () => {
    const A = window.__psd_editor, X = await import('/editor/app/48-info-export.js'), V = await import('/editor/app/27-gradient-editor.js');
    A.selectLayers([0]);
    const grouped = await A.actions.run('layer.group');
    await new Promise(r => setTimeout(r, 1500));
    const names = A.state.doc.layers.map(l => l.name), markers = A.state.doc.layers.filter(l => l.group).length;
    const pngOf = async () => {
      const blobs = [], orig = URL.createObjectURL;
      URL.createObjectURL = b => { try { if (b instanceof Blob) blobs.push(b); } catch {} return orig(b); };
      try { await X.quickExportPng(); } finally { URL.createObjectURL = orig; }
      const h = new Uint8Array(await blobs[0].slice(0, 33).arrayBuffer()), dv = new DataView(h.buffer);
      return { bytes: blobs[0].size, dims: [dv.getUint32(16), dv.getUint32(20)] };
    };
    const shown = await pngOf();
    const gi = A.state.doc.layers.findIndex(l => l.group?.type === 1);
    V.setLayerVisible(gi, false); await new Promise(r => setTimeout(r, 500));
    const hidden = await pngOf();
    V.setLayerVisible(gi, true); await new Promise(r => setTimeout(r, 300));
    return { grouped, names, markers, shown, hidden, err: document.querySelector('#err')?.textContent || '' };
  });
  console.log(JSON.stringify(out));
  assert.equal(out.grouped, true);
  assert.ok(out.markers >= 2);
  assert.deepEqual(out.shown.dims, [9000, 8000]);
  assert.deepEqual(out.hidden.dims, [9000, 8000]);
  assert.ok(out.shown.bytes > 0 && out.hidden.bytes > 0);
  assert.equal(out.err, '');
  assert.deepEqual(errors, []);
  console.log('✓ 超大直通组的分组 PNG / 隐藏组导出正确');
} finally {
  await browser.close();
}

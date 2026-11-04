import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadPlaywright } from './pw.mjs';
import { parsePsdDocument } from '../../core/psd-document.js';

const PW = await loadPlaywright();
assert.ok(PW, 'Playwright required');
const browser = await PW.chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } }), errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${process.argv[2] || 8787}/editor`);
  await page.waitForFunction(() => window.__psd_editor?.docs);
  const fixture = fs.readFileSync(new URL('./fixtures/import-smart-object.psd', import.meta.url));
  await page.setInputFiles('#file', { name: 'import-smart-object.psd', mimeType: 'image/vnd.adobe.photoshop', buffer: fixture });
  await page.waitForFunction(() => window.__psd_editor.state.doc?.layers?.length === 2);
  const imported = await page.evaluate(async () => {
    const A = window.__psd_editor;
    const forbidden = ['selectSO', 'openInside', 'exitSO', 'exitInside', 'saveInside', 'replaceImg', 'applyMesh', 'deform', 'pathWarp'];
    const result = { sos: A.state.sos.length, methods: forbidden.filter(k => k in A),
      names: A.state.doc.layers.map(l => l.name), pixels: A.state.doc.layers.map(l => [...l.rgba.slice(0, 4)]),
      sourceBytes: [...new Uint8Array(A.state.origBuffer)] };
    const saved = await A.buildPsdBuffer();
    result.savedBytes = [...new Uint8Array(saved.buf)];
    await A.docs.openBuffer(saved.buf, 'rasterized-saved.psd');
    result.reopened = { count: A.state.doc.layers.length, sos: A.state.sos.length,
      pixels: A.state.doc.layers.map(l => [...l.rgba.slice(0, 4)]), smart: A.state.doc.layers.some(l => l.isSmartObject) };
    A.selectLayers([1]); A.selectTool('move');
    return result;
  });
  for (const bytes of [imported.sourceBytes, imported.savedBytes]) {
    const d = parsePsdDocument(Uint8Array.from(bytes));
    assert.equal(d.layers.length, 2); assert.ok(d.layers.every(l => !l.smartObject)); assert.equal(d.linkedFiles.length, 0);
    assert.ok(!d.layers.some(l => l.additionalBlocks.some(b => ['SoLd', 'SoLE', 'PlLd', 'plLd', 'FEid', 'FXid', 'FMsk', 'PxSD'].includes(b.key))));
  }
  assert.deepEqual(imported.methods, []);
  assert.equal(imported.sos, 0);
  assert.deepEqual(imported.pixels, [[30, 150, 70, 255], [220, 40, 60, 255]], 'Use the red cached pixels, not the blue embedded source');
  assert.deepEqual(imported.reopened, { count: 2, sos: 0, pixels: imported.pixels, smart: false });

  await page.keyboard.press('Control+t');
  await page.waitForFunction(() => !!window.__psd_editor.transform.state);
  await page.locator('#tfX').fill('3'); await page.locator('#tfX').dispatchEvent('change');
  await page.locator('#tfW').fill('50'); await page.locator('#tfW').dispatchEvent('change');
  await page.locator('#tfH').fill('50'); await page.locator('#tfH').dispatchEvent('change');
  await page.locator('#tfOk').click();
  await page.waitForFunction(() => !window.__psd_editor.transform.state);
  const transformed = await page.evaluate(async () => {
    const A = window.__psd_editor, frame = A.layers.tf(1);
    const saved = await A.buildPsdBuffer();
    await A.docs.openBuffer(saved.buf, 'transformed-saved.psd');
    const layer = A.state.doc.layers.find(l => l.name === 'Cached object');
    return { frame: { x: frame.x, y: frame.y, w: frame.w, h: frame.h }, count: A.state.doc.layers.length,
      smart: A.state.doc.layers.some(l => l.isSmartObject), bounds: layer.bounds, pixels: [...layer.rgba] };
  });
  assert.deepEqual(transformed.frame, { x: 2, y: 0.75, w: 2, h: 1.5 }, 'Ctrl+T still moves and scales the rasterized layer');
  assert.equal(transformed.count, 2); assert.equal(transformed.smart, false);
  assert.equal(transformed.bounds.left, 2);
  for (let i = 0; i < transformed.pixels.length; i += 4) if (transformed.pixels[i + 3]) {
    assert.deepEqual(transformed.pixels.slice(i, i + 3), [220, 40, 60]);
  }
  for (const id of ['edit.transform.warp', 'edit.puppetWarp', 'edit.perspectiveWarp']) {
    const before = await page.evaluate(() => [...new Uint8Array(window.__psd_editor.state.origBuffer)]);
    await page.evaluate(id => { window.__psd_editor.actions.run(id); }, id);
    const dialog = page.locator('dialog.fp-dlg[open]');
    await dialog.waitFor({ state: 'visible' });
    assert.match(await dialog.textContent(), /Pro.*请联系作者/);
    await dialog.locator('.fp-dlg-ok').click();
    const after = await page.evaluate(async () => {
      const A = window.__psd_editor; await A.lastAction;
      return { bytes: [...new Uint8Array(A.state.origBuffer)], li: A.state.li, transform: A.transform.state, sos: A.state.sos.length };
    });
    assert.deepEqual(after, { bytes: before, li: null, transform: null, sos: 0 });
  }
  assert.deepEqual(errors, []);
  console.log('✓ Public browser: cached-pixel import, source/descriptor removal, save/reopen, ordinary Ctrl+T, and notice-only Pro menus');
} finally { await browser.close(); }

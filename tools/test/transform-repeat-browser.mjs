import assert from 'node:assert/strict';
import { loadPlaywright } from './pw.mjs';
const PW = await loadPlaywright();
assert.ok(PW, 'Playwright required');
const browser = await PW.chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } }), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${process.argv[2] || 8787}/editor`);
  await page.waitForFunction(() => window.__psd_editor?.docs);
  await page.evaluate(async () => {
    const F = window.__psd_editor, { writePsd } = await import('/core/psd-write.js');
    const rgba = new Uint8Array(64 * 64 * 4).fill(255);
    const bytes = writePsd({ width: 160, height: 140, layers: [{ name: 'Repeat probe', bounds: { left: 24, top: 30, right: 88, bottom: 94 }, rgba }] });
    await F.docs.openBuffer(bytes.buffer, 'repeat-pixels.psd'); F.selectLayers([0]); F.selectTool('move');
  });
  for (let round = 0; round < 3; round++) {
    const before = await page.evaluate(() => window.__psd_editor.layers.tf(0));
    await page.keyboard.press('Control+t');
    await page.waitForFunction(() => !!window.__psd_editor.transform.state);
    const x = +(await page.locator('#tfX').inputValue());
    await page.locator('#tfX').fill(String(x + 7)); await page.locator('#tfX').dispatchEvent('change');
    await page.locator('#tfW').fill('125'); await page.locator('#tfW').dispatchEvent('change');
    await page.locator(round === 2 ? '#tfCancel' : '#tfOk').click();
    await page.waitForFunction(() => !window.__psd_editor.transform.state);
    const after = await page.evaluate(() => window.__psd_editor.layers.tf(0));
    if (round === 2) assert.deepEqual(after, before, 'Cancelling repeated Ctrl+T restores the previous transform');
    else {
      assert.equal(after.w, before.w * 1.25);
      assert.equal(after.x + after.w / 2, before.x + before.w / 2 + 7);
    }
  }
  assert.deepEqual(errors, []);
  console.log('✓ Ctrl+T ordinary move/scale remains usable across confirm, re-entry and cancel');
} finally { await browser.close(); }

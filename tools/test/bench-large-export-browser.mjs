


import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { loadPlaywright, WEBGPU_ARGS } from './pw.mjs';

const JPG = process.env.PSD_EDITOR_BIG_JPG;
if (!JPG || !existsSync(JPG)) { console.log('跳过：请通过 PSD_EDITOR_BIG_JPG 指定本机大图样例'); process.exit(0); }
const root = path.resolve(import.meta.dirname, '../..');
const port = await new Promise(res => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); }); });
const srv = spawn(process.execPath, [path.join(root, 'server/index.js')], {
  cwd: root, stdio: 'ignore',
  env: { ...process.env, PORT: String(port), PSD_EDITOR_DEV: '1', PSD_EDITOR_AUTH: 'off', PSD_EDITOR_STATE: 'off', PSD_EDITOR_ACCESS_LOG: 'off', PSD_EDITOR_DEV_RELOAD: '0' },
});
const up = async () => { for (let i = 0; i < 120; i++) { try { if ((await fetch(`http://127.0.0.1:${port}/editor`)).ok) return true; } catch {} await new Promise(r => setTimeout(r, 500)); } return false; };
if (!await up()) { console.error('server failed'); srv.kill(); process.exit(1); }

const PW = await loadPlaywright();
if (!PW) throw new Error('Playwright required');
const browser = await PW.chromium.launch({
  executablePath: process.env.CHROMIUM || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: WEBGPU_ARGS, headless: false,
});

async function runScenario(useWasm) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  page.setDefaultTimeout(600000);
  page.on('pageerror', e => errors.push('pageerror: ' + (e.stack || e.message).split('\n')[0]));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const text = m.text();
    if (!useWasm && /net::ERR_FAILED/.test(text)) return;
    errors.push('console: ' + text.slice(0, 200));
  });
  if (!useWasm) await page.route('**/core/native/*.wasm', r => r.abort());
  try {
    await page.goto(`http://127.0.0.1:${port}/editor`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__psd_editor?.paint, null, { timeout: 60000 });
    const t0 = Date.now();
    await page.setInputFiles('#file', JPG);
    await page.waitForFunction(() => {
      const l = window.__psd_editor.state.doc?.layers?.find(x => x && x.lazyRasterSource);
      return !!l && window.__psd_editor.actions.enabled('layer.new');
    }, null, { timeout: 300000 });
    const openMs = Date.now() - t0;
    if (useWasm) await page.evaluate(async () => { const J = await import('/core/jpeg-encode.js'); await J.ensureJpegWasm(); });
    const result = await page.evaluate(async () => {
      const A = window.__psd_editor;
      const X = await import('/editor/app/48-info-export.js');
      const idx = A.state.doc.layers.findIndex(l => l && l.lazyRasterSource);
      const L = A.state.doc.layers[idx];
      if (!L) throw new Error('找不到惰性底层');
      const t = performance.now();
      const out = await X.writeLazyJpeg(L, idx, null, 90, null, null);
      const ms = performance.now() - t;
      const buf = await out.blob.arrayBuffer();
      const dig = await crypto.subtle.digest('SHA-256', buf);
      const sha = [...new Uint8Array(dig)].map(b => b.toString(16).padStart(2, '0')).join('');
      return { ms, bytes: out.blob.size, sha, dims: [A.state.docW, A.state.docH], preview: !!out.preview };
    });
    return { openMs, ...result, errors };
  } finally { await page.close(); }
}

try {

  const wasm = await runScenario(true);
  const js = await runScenario(false);
  const out = { fixture: JPG, wasm, js, ratio: { open: +(js.openMs / wasm.openMs).toFixed(2), export: +(js.ms / wasm.ms).toFixed(2) } };
  console.log(JSON.stringify(out, null, 1));
  if (wasm.sha !== js.sha) { console.error('✗ wasm/JS 输出 SHA 不一致'); process.exitCode = 1; }
  else console.log(`✓ 输出一致（${wasm.bytes} 字节）：JPEG 导出 ${js.ms.toFixed(0)}ms → ${wasm.ms.toFixed(0)}ms（${out.ratio.export}×）`
    + `；打开时间 ${js.openMs}ms / ${wasm.openMs}ms（两次运行的文件缓存/顺序不同，不作为 wasm 结论）`);
} finally {
  await browser.close(); srv.kill();
}

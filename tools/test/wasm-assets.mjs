

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const srcDir = path.join(root, 'core', 'native');
const distDir = path.join(root, 'web', 'dist');
const outDir = path.join(distDir, 'core', 'native');
const files = fs.readdirSync(srcDir).filter(f => f.endsWith('.wasm')).sort();
assert.ok(files.length, 'core/native 下没有 wasm');

if (!fs.existsSync(distDir)) {
  console.log('（跳过：web/dist 尚未构建；npm run verify 会先 build）');
} else {
  for (const f of files) {
    const out = path.join(outDir, f);
    assert.ok(fs.existsSync(out), `web/dist 缺少 ${f}，请运行 npm run build`);
    assert.ok(fs.readFileSync(out).equals(fs.readFileSync(path.join(srcDir, f))), `web/dist/${f} 与 core/native 不一致`);
  }

  const port = await new Promise(res => {
    const s = net.createServer();
    s.listen(0, () => { const p = s.address().port; s.close(() => res(p)); });
  });
  const env = { ...process.env, PORT: String(port), PSD_EDITOR_AUTH: 'off', PSD_EDITOR_STATE: 'off', PSD_EDITOR_ACCESS_LOG: 'off', PSD_EDITOR_DEV_RELOAD: '0' };
  delete env.PSD_EDITOR_DEV;
  const srv = spawn(process.execPath, [path.join(root, 'server/index.js')], { cwd: root, stdio: 'ignore', env });
  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) {
      try { up = (await fetch(`http://127.0.0.1:${port}/editor`)).ok; } catch {  }
      if (!up) await new Promise(r => setTimeout(r, 200));
    }
    assert.ok(up, 'production server 未启动');
    for (const f of files) {
      const r = await fetch(`http://127.0.0.1:${port}/core/native/${f}`);
      assert.equal(r.status, 200, `/core/native/${f} 应可访问（实际 ${r.status}）`);
      assert.match(r.headers.get('content-type') || '', /application\/wasm/, `${f} 的 MIME 应为 application/wasm`);
      const got = new Uint8Array(await r.arrayBuffer());
      assert.ok(Buffer.from(got).equals(fs.readFileSync(path.join(srcDir, f))), `/core/native/${f} 线上字节应与源一致`);
    }
    console.log(`✓ 生产 wasm 资源：${files.length} 个文件可访问且为 application/wasm`);
  } finally {
    srv.kill();
  }
}

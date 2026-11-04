




import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const TARGET = 'wasm32-unknown-unknown';
const CRATES = [
  { dir: 'jpeg-wasm', out: 'jpeg_wasm.wasm' },
  { dir: 'inflate-wasm', out: 'inflate_wasm.wasm' },
  { dir: 'cmyk-wasm', out: 'cmyk_wasm.wasm' },
];

const toolchainHome = os.homedir();
const pick = (name) => process.env[name.toUpperCase()] || (fs.existsSync(path.join(toolchainHome, '.cargo', 'bin', name)) ? path.join(toolchainHome, '.cargo', 'bin', name) : name);
const cargo = pick('cargo');
const rustc = pick('rustc');

const probe = spawnSync(rustc, ['--print', 'target-libdir', '--target', TARGET], { encoding: 'utf8' });
if (probe.status !== 0) {
  console.error(`找不到 ${TARGET} 的 Rust 标准库。\n`
    + `  当前 rustc：${rustc}\n`
    + `  修复：rustup target add ${TARGET}\n`
    + `  如果 PATH 里有 Homebrew rustc，请显式指定 RUSTC=~/.cargo/bin/rustc 再跑。`);
  process.exit(1);
}

const outDir = path.join(ROOT, 'core', 'native');
fs.mkdirSync(outDir, { recursive: true });
for (const c of CRATES) {
  const manifest = path.join(ROOT, 'native', c.dir, 'Cargo.toml');
  console.log(`\n▶ ${c.dir}`);
  const r = spawnSync(cargo, ['build', '--release', '--locked', '--target', TARGET, '--manifest-path', manifest], {
    stdio: 'inherit', env: { ...process.env, RUSTC: rustc },
  });
  if (r.status !== 0) process.exit(r.status || 1);
  const wasm = path.join(ROOT, 'native', c.dir, 'target', TARGET, 'release', c.out);
  if (!fs.existsSync(wasm)) {
    console.error(`构建产物不存在：${wasm}`);
    process.exit(1);
  }
  fs.copyFileSync(wasm, path.join(outDir, c.out));
  fs.chmodSync(path.join(outDir, c.out), 0o644);
  const bytes = fs.readFileSync(wasm);
  const hash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  console.log(`✓ ${c.out}  ${(bytes.length / 1024).toFixed(1)} KB  sha256 ${hash}…`);
}
console.log('\n完成。core/native/*.wasm 要一起提交（部署不带 Rust 工具链），再跑 npm run build 同步到 web/dist。');

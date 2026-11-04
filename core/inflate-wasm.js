



import { setInflateBackend } from './inflate.js';

let mod = null, loadP = null;
let runs = 0, fallbacks = 0;


export function inflateWasmStats() { return { runs, fallbacks }; }

export function setInflateWasmBytes(bytes) {
  try {
    const inst = new WebAssembly.Instance(new WebAssembly.Module(bytes));
    mod = { exports: inst.exports, memory: inst.exports.memory };
    install();
    return true;
  } catch { mod = null; return false; }
}

export function warmInflateWasm() {
  if (mod || loadP) return loadP;
  if (typeof fetch !== 'function') return null;
  loadP = fetch('/core/native/inflate_wasm.wasm').then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
    .then(ab => setInflateWasmBytes(new Uint8Array(ab)))
    .then(ok => { if (!ok) throw new Error('instantiate failed'); return true; })
    .catch(() => { mod = null; loadP = null; return false; });
  return loadP;
}

function install() {
  setInflateBackend((src, { raw, expectedSize } = {}) => {
    const E = mod.exports;
    try {

      const hint = expectedSize > 0 ? expectedSize : (1 << 16);
      const maxOut = expectedSize > 0 ? expectedSize * 4 + 65536 : (1 << 30);
      const inPtr = E.inf_reset(src.length, hint);
      if (inPtr < 0) { fallbacks++; return null; }
      new Uint8Array(mod.memory.buffer).set(src, inPtr);
      const len = E.inf_run(raw ? 1 : 0, maxOut);
      if (len < 0) { fallbacks++; return null; }
      runs++;
      return new Uint8Array(mod.memory.buffer, E.inf_out_base(), len).slice();
    } catch { fallbacks++; return null; }
  });
  return true;
}

export async function ensureInflateWasm() {
  const r = await warmInflateWasm();
  return r === true && !!mod;
}




let mod = null, loadP = null;

export function setCmykWasmBytes(bytes) {
  try {
    const inst = new WebAssembly.Instance(new WebAssembly.Module(bytes));
    mod = { exports: inst.exports, memory: inst.exports.memory };
    return true;
  } catch { mod = null; return false; }
}

export function warmCmykWasm() {
  if (mod || loadP) return loadP;
  if (typeof fetch !== 'function') return null;
  loadP = fetch('/core/native/cmyk_wasm.wasm').then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
    .then(ab => setCmykWasmBytes(new Uint8Array(ab)))
    .then(ok => { if (!ok) throw new Error('instantiate failed'); return true; })
    .catch(() => { mod = null; loadP = null; return false; });
  return loadP;
}

export function rgbaBandToCmykWasm(raw, pixels) {
  if (!mod || !(pixels > 0)) return null;
  const E = mod.exports;
  const inPtr = E.cmyk_reset(pixels);
  if (inPtr < 0) return null;
  new Uint8Array(mod.memory.buffer).set(raw.subarray(0, pixels * 4), inPtr);
  if (E.cmyk_run(pixels) !== 0) return null;
  return new Uint8Array(mod.memory.buffer, E.cmyk_out_ptr(), pixels * 4).slice();
}

export async function ensureCmykWasm() { return (await warmCmykWasm()) === true && !!mod; }



export const LAB_DISABLED_BLENDS = new Set(['dark', 'lite', 'diff', 'div ', 'smud', 'idiv', 'fsub', 'fdiv']);






export const PS32_GROUP_BAD_BLENDS = new Set([
  'scrn', 'over', 'sLit', 'hLit', 'vLit', 'lLit', 'pLit', 'hMix', 'idiv', 'lbrn', 'div ', 'smud',
]);


export function blendKeysForMode(keys, mode) {
  return mode === 9 ? keys.filter(k => !LAB_DISABLED_BLENDS.has(k)) : keys;
}


export function blendKeysForLayer(keys, { mode, depth } = {}) {
  const out = blendKeysForMode(keys, mode);
  return depth === 32 ? out.filter(k => !PS32_GROUP_BAD_BLENDS.has(k)) : out;
}

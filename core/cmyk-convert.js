


export function rgbaBandToCmykJs(raw, pixels) {
  const out = new Uint8Array(pixels * 4);
  for (let i = 0; i < pixels; i++) {
    const a = raw[i * 4 + 3] / 255;
    const r = (raw[i * 4] * a + 255 * (1 - a)) / 255;
    const g = (raw[i * 4 + 1] * a + 255 * (1 - a)) / 255;
    const b = (raw[i * 4 + 2] * a + 255 * (1 - a)) / 255;
    const k = 1 - Math.max(r, g, b), ik = 1 - k;
    out[i * 4] = Math.round((ik > 1e-6 ? (1 - r - k) / ik : 0) * 255);
    out[i * 4 + 1] = Math.round((ik > 1e-6 ? (1 - g - k) / ik : 0) * 255);
    out[i * 4 + 2] = Math.round((ik > 1e-6 ? (1 - b - k) / ik : 0) * 255);
    out[i * 4 + 3] = Math.round(k * 255);
  }
  return out;
}

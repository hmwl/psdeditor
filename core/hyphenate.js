









import { patterns, leftmin as PAT_LEFTMIN, rightmin as PAT_RIGHTMIN } from './hyphenate-en.js';

let trie = null;
function compile() {
  if (trie) return trie;
  trie = { _points: [] };
  for (const size in patterns) {
    if (!Object.prototype.hasOwnProperty.call(patterns, size)) continue;
    const chunks = patterns[size].match(new RegExp('.{1,' + (+size) + '}', 'g')) || [];
    for (const chunk of chunks) {
      const chars = chunk.replace(/[0-9]/g, '').split('');
      const points = chunk.split(/\D/);
      let t = trie;
      for (const c of chars) {
        const code = c.charCodeAt(0);
        if (!t[code]) t[code] = { _points: [] };
        t = t[code];
      }
      t._points = points.map(v => +v || 0);
    }
  }
  return trie;
}







export function hyphenateWord(word, o = {}) {
  if (!word || word.length < 4) return [];
  const T = compile();
  const padded = `_${word.toLowerCase()}_`;
  const len = padded.length;
  const points = new Array(len).fill(0);
  for (let i = 0; i < len; i++) {
    let t = T;
    for (let j = i; j < len; j++) {
      t = t[padded.charCodeAt(j)];
      if (!t) break;
      const pts = t._points;
      if (pts) for (let k = 0; k < pts.length; k++) if (pts[k] > points[i + k]) points[i + k] = pts[k];
    }
  }
  const minPre = Math.max(PAT_LEFTMIN, o.minPre ?? 2), minPost = Math.max(PAT_RIGHTMIN, o.minPost ?? 2);
  const out = [];
  for (let i = 1; i < len - 1; i++) {
    const offset = i - 1;
    if (offset >= minPre && offset <= word.length - minPost && points[i] % 2 === 1) out.push(offset);
  }
  return out;
}

export const isLatinWord = w => /^[A-Za-z][A-Za-z'\u2019-]*[A-Za-z]$|^[A-Za-z]$/.test(w);

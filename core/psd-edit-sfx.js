export function createSfxOps(h) {
  const copyLayerBlocks = {
    validate(state, op, i) {
      h.needLayer(state, i, op, op.from); h.needLayer(state, i, op, op.to);
      if (!Array.isArray(op.keys) || !op.keys.length || !op.keys.every(k => typeof k === 'string' && k.length === 4)) throw h.opFail(i, op, 'keys 必须是非空的四字符块名数组');
      if (op.keys.some(k => ['lsct', 'lsdk', 'luni', 'lyid', 'SoLd', 'PlLd', 'plLd', 'SoLE', 'TySh'].includes(k))) throw h.opFail(i, op, '分组 / 名称 / id / 智能对象 / 文字块不能这样拷（会破坏图层身份）');
      return { affected: [op.to], note: `图层 ${op.from} → ${op.to} 拷贝 ${op.keys.join(' ')}` };
    },
    apply(ab, state, op) {
      let out = ab, n = 0;
      for (const k of op.keys) {
        const b = h.readLayerBlock(out, op.from, k);
        if (!b) continue;
        out = h.upsertLayerBlock(out, op.to, k, b.slice()); n++;
      }
      return { buffer: out, result: { changed: n > 0 } };
    },
    structural: true,
  };

  return { copyLayerBlocks };
}

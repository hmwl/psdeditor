
import assert from 'node:assert/strict';
import { collectCompatibilityWarnings } from '../../server/pipeline.js';

const doc = (adjustment) => ({ warnings: [], layers: [{ name: 'a', adjustment }] });


{
  const w = collectCompatibilityWarnings(doc({ key: 'curv', label: '曲线',
    params: { extra: [{ channelId: 0, points: [[0, 0], [128, 140], [255, 255]] }] } }));
  assert.equal(w.filter((x) => x.code === 'adjustment-layer').length, 0, '可渲染的调整层不应告警：' + JSON.stringify(w));
}

{
  const w = collectCompatibilityWarnings(doc({ key: 'CgEd', label: '亮度/对比度',
    params: { desc: { brightnessMode: { value: 'brightnessModeLight' }, Brgh: 0, Cntr: 0 } } }));
  assert.equal(w.filter((x) => x.code === 'adjustment-layer').length, 1, '无法渲染的调整层必须告警');
}
console.log('✓ 服务端兼容性提示：只对渲染不了的调整层告警');

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parsePsdDocument } from '../../core/psd-document.js';
import { resourceHandler } from '../../core/psd-resources.js';
import { readToolMetadata } from '../../core/tool-metadata.js';

const h = resourceHandler(1073);



const file = new URL('../../corpus/real/probe-misc.psd', import.meta.url);
if (fs.existsSync(file)) {
  const buf = fs.readFileSync(file);
  const doc = parsePsdDocument(new Uint8Array(buf));
  const r = doc.imageResources.find(x => x.id === 1073);
  assert.ok(r?.data, '1073 走语义解析');
  assert.equal(r.data.version, 3);
  assert.deepEqual(r.data.samplers.map(s => [s.horizontal, s.vertical, s.depth]), [[120, 120, 8]]);
  assert.deepEqual(new Uint8Array(h.write(r.data)), new Uint8Array(r._raw), '取样器资源字节往返');
  const meta = readToolMetadata(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  assert.equal(meta.samplerReadOnly, false, '工具元数据可以读写取样器');
  assert.deepEqual(meta.samplers.samplers.map(s => [s.horizontal, s.vertical]), [[120, 120]]);

  const old = doc.imageResources.find(x => x.id === 1038);
  if (old) {
    assert.equal(old.data.version, 1);
    assert.deepEqual(old.data.samplers.map(s => [s.horizontal, s.vertical]), [[120, 120]]);
    const h38 = resourceHandler(1038);
    assert.deepEqual(new Uint8Array(h38.write(old.data)), new Uint8Array(old._raw), '1038 字节往返');
  }
  console.log('✓ 图像资源 1073：PS 样本的 Color Sampler v3 坐标/位深解析、字节往返与工具元数据读取');
}


{
  const model = { version: 3, samplers: [
    { flags: 14, horizontal: 10, vertical: 20, colorSpace: 0xffff, depth: 8 },
    { flags: 14, horizontal: 30, vertical: 40, colorSpace: 0xffff, depth: 8 },
  ] };
  const bytes = h.write(model);
  const back = h.parse(bytes);
  assert.deepEqual(back.samplers.map(s => [s.horizontal, s.vertical]), [[10, 20], [30, 40]]);
  assert.deepEqual(back.samplers.map(s => s.flags), [14, 14]);
  assert.deepEqual(new Uint8Array(h.write(back)), new Uint8Array(bytes));
  console.log('✓ 图像资源 1073：合成取样器写入/回读一致');
}

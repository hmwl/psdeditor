import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildTxt2ForText } from '../../core/txt2-patch.js';
import { parseEngineData } from '../../core/engine-data.js';
import { parsePsdFull } from '../../core/psd-parse.js';

const textObjects = payload => {
  const ed = parseEngineData(payload);
  const model = ed?.['1']?.['1'];
  assert.ok(model, 'Txt2 has /1/1');
  return { ed, model, keys: Object.keys(model).filter(k => /^\d+$/.test(k)).map(Number).sort((a, b) => a - b) };
};
const fontName = (ed, i) => String(ed?.['0']?.['1']?.['0']?.[i]?.['0']?.['0']?.['0'] || '');
const objectText = obj => String(obj?.['0']?.['0'] || '');
const objectStyle = obj => obj?.['0']?.['6']?.['0']?.[0]?.['0']?.['0']?.['6'];


{
  const texts = ['Alpha\r', '汉字段落\r', 'Third\r'];
  const styles = [{ font: 'ArialMT', fontSize: 24 }, { font: 'SimSun', fontSize: 36 }, { font: 'TimesNewRomanPSMT', fontSize: 48 }];
  const indexes = [7, 2, 5];
  const payload = buildTxt2ForText(texts, styles, indexes);
  assert.ok(payload?.length);
  const { ed, model, keys } = textObjects(payload);
  assert.deepEqual(keys, [0, 1, 2, 3, 4, 5, 6, 7], 'Txt2 object array is dense through max TextIndex');
  for (const missing of [0, 1, 3, 4, 6]) assert.equal(objectText(model[String(missing)]), '\r', 'unused TextIndex holds an empty placeholder');
  for (let i = 0; i < texts.length; i++) {
    const obj = model[String(indexes[i])];
    assert.equal(objectText(obj), texts[i]);
    const f6 = objectStyle(obj);
    assert.equal(f6['1'], styles[i].fontSize, 'font size follows the layer');
    assert.equal(fontName(ed, f6['0']), styles[i].font, 'style font index points at the layer font');
    assert.equal(obj['0']['5']['0'][0]['1'], [...texts[i]].length, 'style run length matches the text');
  }
}


{
  const { model, keys } = textObjects(buildTxt2ForText(['A\r', 'B\r']));
  assert.deepEqual(keys, [0, 1]);
  assert.equal(objectText(model['0']), 'A\r');
  assert.equal(objectText(model['1']), 'B\r');
  const dup = textObjects(buildTxt2ForText(['X\r', 'Y\r'], null, [1, 1]));
  assert.deepEqual(dup.keys, [0, 1, 2], 'duplicate TextIndex values are made unique and the array is dense');
  assert.equal(objectText(dup.model['1']), 'X\r');
  assert.equal(objectText(dup.model['2']), 'Y\r');
}


{
  const { keys } = textObjects(buildTxt2ForText(['Only\r'], null, [9]));
  assert.deepEqual(keys, [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
}


const sample = new URL('../../corpus/real/probe-text.psd', import.meta.url);
if (fs.existsSync(sample)) {
  const buf = fs.readFileSync(sample);
  const layers = parsePsdFull(buf).layers.filter(l => l.text && l.text['Txt ']);
  assert.ok(layers.length > 2, 'multi-text sample');
  const texts = layers.map(l => String(l.text['Txt ']));
  const styles = layers.map(l => {
    const ed = parseEngineData(Uint8Array.from(l.text.EngineData || new Uint8Array(0)));
    const r0 = ed?.EngineDict?.StyleRun?.RunArray?.[0]?.StyleSheet?.StyleSheetData || {};
    const font = r0.Font != null ? ed?.ResourceDict?.FontSet?.[r0.Font]?.Name : null;
    return { font, fontSize: +r0.FontSize, leading: +r0.Leading };
  });
  const indexes = layers.map(l => l.text.TextIndex);
  const payload = buildTxt2ForText(texts, styles, indexes);
  assert.ok(payload?.length);
  const { ed, model, keys } = textObjects(payload);
  assert.deepEqual(keys, Array.from({ length: Math.max(...indexes) + 1 }, (_, i) => i));
  for (let i = 0; i < layers.length; i++) {
    const obj = model[String(indexes[i])];
    assert.equal(objectText(obj).replace(/\r/g, ''), texts[i].replace(/\r/g, ''), `text ${i}`);
    const f6 = objectStyle(obj);
    if (styles[i].font) assert.equal(fontName(ed, f6['0']), styles[i].font, `font ${i}`);
    if (Number.isFinite(styles[i].fontSize)) assert.equal(f6['1'], styles[i].fontSize, `size ${i}`);
  }
  console.log(`✓ 多文字 Txt2：${layers.length} 层按 TextIndex/字体表写回`);
} else {
  console.log('✓ 多文字 Txt2：TextIndex/字体表/重复索引（无真实样本）');
}

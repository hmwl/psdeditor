import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parsePsdDocument } from '../../core/psd-document.js';
import { parsePsdRaster } from '../../core/psd-raster.js';
import { rasterizeSmartObjects } from '../../core/rasterize-smart-objects.js';
import { buildCatalog } from '../../server/catalog.js';
import { buildOpenApi } from '../../server/openapi.js';
import { executeEdit, checkOps } from '../../server/edit-api.js';
import { renderLayers } from '../../server/doc-render.js';
import { createDoc, getDoc } from '../../server/workspace.js';

const source = fs.readFileSync(new URL('./fixtures/import-smart-object.psd', import.meta.url));
const converted = rasterizeSmartObjects(source);
const sourceDoc = parsePsdDocument(source), convertedDoc = parsePsdDocument(converted);
assert.ok(sourceDoc.layers.some(layer => layer.smartObject), 'Fixture must contain a placed object');
assert.equal(convertedDoc.layers.length, sourceDoc.layers.length, 'Import preserves separate layers');
assert.ok(convertedDoc.layers.every(layer => !layer.smartObject), 'Imported layers contain no editable object');
assert.ok(!convertedDoc.linkedFiles?.length, 'Embedded source bytes are removed');
const raster = await parsePsdRaster(converted);
assert.deepEqual([...raster.layers[1].rgba.slice(0, 4)], [220, 40, 60, 255], 'Use saved red pixels, not the blue embedded source');
assert.deepEqual([...raster.layers[0].rgba.slice(0, 4)], [30, 150, 70, 255], 'Other layers remain intact');
const rendered = await renderLayers(source);
assert.deepEqual([...rendered.data.slice(0, 4)], [220, 40, 60, 255], 'Server rendering uses cached appearance');
const result = await executeEdit(source, [{ op: 'renameLayer', index: 1, name: 'Cached pixels' }], { recomposite: false, renderText: false });
assert.ok(parsePsdDocument(result.buffer).layers.every(layer => !layer.smartObject));
assert.equal(parsePsdDocument(result.buffer).layers[1].unicodeName, 'Cached pixels');
const stored = createDoc('fixture-owner', 'fixture.psd', source);
assert.ok(parsePsdDocument(getDoc('fixture-owner', stored.id).buffer).layers.every(layer => !layer.smartObject), 'MCP imports also discard editable source data');

const removed = ['deform', 'setMesh', 'createDeform', 'replaceSmartObject', 'replaceSmartObjectImage', 'setSmartObjectDescriptor',
  'convertToSmartObject', 'detachSmartObject', 'addGallerySmartFilter', 'setSmartFilterEntry', 'setStackMode', 'addSmartFilter', 'setSmartFilters'];
const catalog = new Set(buildCatalog().ops.map(op => op.op));
for (const op of removed) {
  assert.equal(catalog.has(op), false, `${op} is absent from the catalog`);
  assert.throws(() => checkOps([{ op }]), /未知 op/, `${op} has no implementation`);
}
for (const file of ['private/smart-object.js', 'private/warp-write.js', 'private/deform.js', 'private/fragment.js', 'private/smart-filter.js', 'private/index.js', 'so-api.js', 'edit-ops-smartfilter.js']) {
  assert.equal(fs.existsSync(new URL('../../server/' + file, import.meta.url)), false, `${file} must be removed, not hidden behind a feature switch`);
}
const paths = buildOpenApi().paths;
for (const path of ['/api/render', '/api/psd/info', '/api/so/resolve', '/api/so/writeback', '/api/so/filters', '/api/so/filters/writeback']) assert.equal(paths[path], undefined);
console.log('✓ Cached smart-object pixels import as independent raster layers; source editing and specialized writers are absent');

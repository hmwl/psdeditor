import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { createPsd } from '../../core/psd-new.js';
import { loadPlaywright } from './pw.mjs';

const root = path.resolve(import.meta.dirname, '../..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'psd-release-security-'));
const key = crypto.randomBytes(24).toString('hex');
const fullKey = crypto.randomBytes(24).toString('hex');
const secret = crypto.randomBytes(32).toString('hex');
fs.writeFileSync(path.join(temp, 'keys.json'), JSON.stringify([
  { key, name: 'restricted-test', features: ['*', '!fonts.map'], rpm: 1000 },
  { key: fullKey, name: 'full-test', features: ['*'], rpm: 1000 },
]));
const portProbe = net.createServer();
portProbe.listen(0, '127.0.0.1');
await once(portProbe, 'listening');
const port = portProbe.address().port;
await new Promise(resolve => portProbe.close(resolve));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('PSD_EDITOR_')));
Object.assign(env, { PORT: String(port), PSD_EDITOR_API_KEYS_FILE: path.join(temp, 'keys.json'),
  PSD_EDITOR_PLANS_FILE: path.join(temp, 'plans.json'), PSD_EDITOR_STATE: 'off', PSD_EDITOR_STATE_DIR: temp,
  PSD_EDITOR_ACCESS_LOG: 'off', PSD_EDITOR_USER_FONT_DIR: path.join(temp, 'fonts') });
env.PSD_EDITOR_SESSION_SECRET = secret;
const child = spawn(process.execPath, ['server/index.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
const closed = once(child, 'close');
let logs = '';
for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => { logs = (logs + bytes).slice(-12000); });
const base = `http://127.0.0.1:${port}`;
const headers = { 'X-Api-Key': key };
const request = (url, init = {}) => fetch(base + url, { ...init, signal: AbortSignal.timeout(10000) });
const json = (url, body, auth = headers) => request(url, {
  method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const unavailable = async response => {
  assert.equal(response.status, 410);
  assert.equal((await response.json()).code, 'unsupported_operation');
};

try {
  let ready = false;
  for (let n = 0; n < 100; n++) {
    if (child.exitCode !== null) throw new Error('Server failed to start: ' + logs);
    try { ready = (await request('/api/catalog')).ok; } catch {}
    if (ready) break;
    await delay(100);
  }
  assert.ok(ready, 'Server readiness timeout: ' + logs);
  for (const route of ['/core/engine.js', '/core/psd-parse.js', '/editor/main.js', '/server/private/deform.js',
    '/server/engine/engine.js', '/server/api-keys.json', '/.env', '/api/dev/reload']) {
    for (const encoding of ['identity', 'gzip']) {
      const response = await request(route, { headers: { 'Accept-Encoding': encoding } });
      assert.equal(response.status, 404, `${route} (${encoding}) must stay private by default`);
    }
  }
  assert.equal((await request('/api/engine')).status, 401);
  assert.equal((await request('/api/engine', { headers })).status, 403, 'API keys cannot download engine bundles directly');
  assert.equal((await request('/api/account')).status, 401);
  const legacyBody = Buffer.from(JSON.stringify({ sid: crypto.randomBytes(16).toString('hex'), exp: Date.now() + 60000, scope: 'editor' })).toString('base64url');
  const legacyToken = legacyBody + '.' + crypto.createHmac('sha256', secret).update(legacyBody).digest('base64url');
  assert.equal((await request('/api/account', { headers: { Authorization: 'Bearer ' + legacyToken } })).status, 200,
    'Valid anonymous sessions remain usable after an upgrade');
  const anon = await json('/api/session', {} , {});
  assert.equal(anon.status, 200, 'Anonymous editor access remains available');
  assert.equal((await json('/api/session', {}, { 'X-Api-Key': 'invalid' })).status, 401);
  const sessionResponse = await json('/api/session', {});
  assert.equal(sessionResponse.status, 200);
  const session = await sessionResponse.json();
  const sessionHeaders = { Authorization: 'Bearer ' + session.token };
  const account = await (await request('/api/account', { headers: sessionHeaders })).json();
  assert.equal(account.principal.kind, 'session');
  assert.ok(account.features.denied.includes('fonts.map'), 'Sessions inherit the key feature restrictions');
  assert.equal(account.limits.rpm, 1000, 'Sessions inherit the key request quota');
  assert.equal((await json('/api/session', {}, sessionHeaders)).status, 401, 'A restricted session cannot mint a new privileged session');

  for (const auth of [headers, sessionHeaders, { 'X-Api-Key': fullKey }]) {
    for (const route of ['/api/so/resolve', '/api/so/writeback', '/api/so/filters/writeback', '/api/render', '/api/psd/info', '/api/doc/edit']) {
      await unavailable(await json(route, { edit: { points: [{ x: 0, y: 0 }] } }, auth));
    }
  }
  const psd = createPsd({ width: 2, height: 2 });
  const removed = ['setMesh', 'deform', 'replaceSmartObject', 'replaceSmartObjectImage', 'createDeform', 'setSmartObjectDescriptor', 'convertToSmartObject', 'setSmartFilterEntry'];
  for (const op of removed) {
    for (const route of ['/api/doc/edit', '/api/doc/edit/plan']) {
      const form = new FormData();
      form.set('psd', new Blob([psd]), 'test.psd'); form.set('ops', JSON.stringify([{ op }]));
      const response = await request(route, { method: 'POST', headers, body: form });
      assert.equal(response.status, 400, `${route}: ${op} must be unavailable`);
    }
  }
  const rpc = async (name, args) => (await json('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).json();
  const created = await rpc('new_document', { width: 2, height: 2 });
  assert.ok(!created.error && !created.result.isError, JSON.stringify(created));
  const document = JSON.parse(created.result.content.find(part => part.type === 'text').text);
  for (const op of removed) {
    const result = await rpc('edit_document', { doc_id: document.doc_id, ops: [{ op }] });
    assert.equal(result.result.isError, true);
    assert.match(result.result.content[0].text, /未知 op/);
  }
  for (const name of ['replace_smart_object', 'get_smart_filters']) assert.ok((await rpc(name, {})).error, `${name} has no registered MCP tool`);
  const ordinary = await rpc('edit_document', { doc_id: document.doc_id, ops: [{ op: 'renameLayer', index: 0, name: 'ordinary edit' }] });
  assert.ok(!ordinary.error && !ordinary.result.isError, 'Ordinary editing remains available');
  if (process.argv.includes('--browser')) {
    const pw = await loadPlaywright();
    assert.ok(pw, 'Playwright is required for --browser');
    const browser = await pw.chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(base + '/editor', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.querySelector('#menubar').children.length > 0);
      await page.locator('.home-card[data-action="file.new"]').click();
      await page.locator('#ndW').fill('16'); await page.locator('#ndH').fill('16');
      await page.locator('#ndOk').click();
      await page.waitForFunction(() => !document.querySelector('#newLayerBtn').disabled);
      assert.equal(await page.locator('input[type=password]').count(), 0);
      assert.equal(await page.locator('#engineWarn').count(), 0, 'The production engine loads for anonymous sessions');
      assert.equal(await page.evaluate(value => [...Object.values(localStorage), ...Object.values(sessionStorage)].some(item => item.includes(value)), fullKey), false);
      assert.deepEqual(errors, []);
      console.log('✓ Production browser: anonymous session, engine initialization, new document, no stored access key');
    } finally { await browser.close(); }
  }
  console.log('✓ Production HTTP: source isolation, session permissions and quotas, unsupported REST and MCP edits rejected');
} finally {
  child.kill('SIGTERM');
  const killTimer = setTimeout(() => child.kill('SIGKILL'), 5000);
  await closed;
  clearTimeout(killTimer);
  fs.rmSync(temp, { recursive: true, force: true });
}

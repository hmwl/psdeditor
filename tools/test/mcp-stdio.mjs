import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../../server/mcp-stdio.js', import.meta.url));
const rpc = (id, method, params) => ({ jsonrpc: '2.0', ...(id == null ? {} : { id }), method, ...(params ? { params } : {}) });
const json = (res, body, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

async function fixture(t, handler) {
  const state = { sessions: 0, requests: [] };
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const msg = body ? JSON.parse(body) : null;
    state.requests.push({ url: req.url, headers: req.headers, msg });
    if (req.url === '/api/session') {
      state.sessions++;
      setTimeout(() => json(res, { token: 'test-session-token' }), 20);
    } else handler(req, res, msg, state);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  state.base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { server.closeAllConnections(); server.close(); });
  return state;
}

async function exchange(state, messages, env = {}) {
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, PSD_EDITOR_API_KEY: '', PSD_EDITOR_MCP_URL: state.base + '/mcp', ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let output = '', stderr = '';
  child.stdout.on('data', data => { output += data; });
  child.stderr.on('data', data => { stderr += data; });
  const timer = setTimeout(() => child.kill('SIGKILL'), 10000);
  child.stdin.end(messages.map(message => JSON.stringify(message)).join('\n') + '\n');
  const [code, signal] = await once(child, 'close');
  clearTimeout(timer);
  assert.equal(signal, null, stderr);
  assert.equal(code, 0, stderr);
  return output.trim() ? output.trim().split('\n').map(line => JSON.parse(line)) : [];
}

test('concurrent no-key requests share one session; tool schemas retain local parameters', async t => {
  const state = await fixture(t, (req, res, msg) => {
    assert.equal(req.headers.authorization, 'Bearer test-session-token');
    const tools = [{ name: 'open_document', inputSchema: { properties: { base64: {} } } },
      { name: 'replace_smart_object', inputSchema: { properties: { image_base64: {} } } },
      { name: 'export_document', inputSchema: { properties: {} } }];
    json(res, { jsonrpc: '2.0', id: msg.id, result: { tools } });
  });
  const replies = await exchange(state, [rpc(1, 'tools/list'), rpc(2, 'tools/list'), rpc(3, 'tools/list')]);
  assert.equal(state.sessions, 1);
  assert.equal(replies.length, 3);
  for (const { result } of replies) {
    assert.equal(result.tools[0].inputSchema.properties.path.type, 'string');
    assert.equal(result.tools[1].inputSchema.properties.image_path.type, 'string');
    assert.equal(result.tools[2].inputSchema.properties.save_to.type, 'string');
  }
});

test('explicit invalid key never creates a fallback session; HTTP errors are RPC errors', async t => {
  const state = await fixture(t, (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer invalid-test-key');
    json(res, { error: 'invalid key' }, 401);
  });
  const [reply] = await exchange(state, [rpc(10, 'tools/list')], { PSD_EDITOR_API_KEY: 'invalid-test-key' });
  assert.equal(state.sessions, 0);
  assert.equal(reply.id, 10);
  assert.equal(reply.error.code, -32000);
  assert.match(reply.error.message, /HTTP 401.*invalid key/);
  assert.doesNotMatch(reply.error.message, /重新连接/);
});

test('expired sessions keep their identity and ask for reconnection', async t => {
  const state = await fixture(t, (req, res) => json(res, { error: 'session expired' }, 401));
  const replies = await exchange(state, [rpc(1, 'tools/list'), rpc(2, 'tools/list')]);
  assert.equal(state.sessions, 1);
  assert.equal(replies.length, 2);
  for (const reply of replies) assert.match(reply.error.message, /HTTP 401.*重新连接/);
});

test('notifications produce no stdout even if the upstream sends an error or a response', async t => {
  const state = await fixture(t, (req, res, msg) => {
    json(res, { jsonrpc: '2.0', id: null, error: { code: -32601, message: 'unknown method' } }, msg.method === 'notification/error' ? 400 : 200);
  });
  assert.deepEqual(await exchange(state, [rpc(null, 'notification/error'), rpc(null, 'notification/response')]), []);
});

test('HTTP RPC codes are retained and malformed success bodies become RPC errors', async t => {
  const state = await fixture(t, (req, res, msg) => {
    if (msg.method === 'rpc/error') return json(res, { jsonrpc: '2.0', id: null, error: { code: -32602, message: 'bad params', data: { field: 'name' } } }, 400);
    if (msg.method === 'rpc/plain') return json(res, { error: 'not an RPC response' });
    res.end('<html>unavailable</html>');
  });
  const replies = await exchange(state, [rpc(1, 'rpc/error'), rpc(2, 'rpc/plain'), rpc(3, 'rpc/html')]);
  const error = replies.find(reply => reply.id === 1).error;
  assert.equal(error.code, -32602);
  assert.deepEqual(error.data, { field: 'name' });
  assert.equal(replies.find(reply => reply.id === 2).error.code, -32603);
  assert.equal(replies.find(reply => reply.id === 3).error.code, -32603);
});

test('redirects are rejected and requests time out', async t => {
  let followed = false;
  const state = await fixture(t, (req, res, msg) => {
    if (req.url === '/redirect-target') { followed = true; return res.end('redirected'); }
    if (msg.method === 'rpc/redirect') { res.writeHead(302, { Location: '/redirect-target' }); return res.end(); }

  });
  const replies = await exchange(state, [rpc(1, 'rpc/redirect'), rpc(2, 'rpc/timeout')], { PSD_EDITOR_MCP_STDIO_TIMEOUT_MS: '100' });
  assert.equal(followed, false);
  assert.equal(replies.length, 2);
  for (const reply of replies) assert.equal(reply.error.code, -32603);
  assert.match(replies.find(reply => reply.id === 2).error.message, /timeout|aborted/i);
});

test('local upload paths work; export filenames stay in the directory and existing files are preserved', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'psd_editor-stdio-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'synthetic.psd'), image = path.join(dir, 'synthetic.png');
  fs.writeFileSync(source, 'synthetic PSD');
  fs.writeFileSync(image, 'synthetic image');
  const state = await fixture(t, (req, res, msg, s) => {
    if (req.url === '/export') return res.end('export bytes');
    const a = msg.params.arguments;
    if (msg.params.name === 'open_document') {
      assert.equal(a.base64, Buffer.from('synthetic PSD').toString('base64'));
      assert.equal(a.name, 'synthetic.psd');
      assert.equal(a.path, undefined);
    }
    if (msg.params.name === 'replace_smart_object') {
      assert.equal(a.image_base64, Buffer.from('synthetic image').toString('base64'));
      assert.equal(a.image_path, undefined);
    }
    assert.equal(a.save_to, undefined);
    const sc = { url: s.base + '/export', filename: '..\\..\\escaped.psd' };
    json(res, { jsonrpc: '2.0', id: msg.id, result: { structuredContent: sc, content: [{ type: 'text', text: JSON.stringify(sc) }] } });
  });
  const call = (id, name, args) => rpc(id, 'tools/call', { name, arguments: args });
  const outDir = path.join(dir, 'outputs');
  const existing = path.join(dir, 'existing.psd'), symlink = path.join(dir, 'linked.psd');
  fs.writeFileSync(existing, 'original bytes');
  fs.symlinkSync(existing, symlink);
  const replies = await exchange(state, [
    call(1, 'open_document', { path: source }),
    call(2, 'replace_smart_object', { image_path: image }),
    call(3, 'export_document', { save_to: outDir + path.sep }),
    call(4, 'export_document', { save_to: existing }),
    call(5, 'export_document', { save_to: symlink }),
  ]);
  assert.equal(replies.length, 5);
  assert.equal(fs.readFileSync(path.join(outDir, 'escaped.psd'), 'utf8'), 'export bytes');
  assert.equal(fs.existsSync(path.join(dir, 'escaped.psd')), false);
  assert.equal(fs.readFileSync(existing, 'utf8'), 'original bytes');
  assert.equal(replies.find(reply => reply.id === 3).result.structuredContent.saved_to, path.join(outDir, 'escaped.psd'));
  for (const id of [4, 5]) {
    const result = replies.find(reply => reply.id === id).result;
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.saved_to, undefined);
  }
});

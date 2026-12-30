import assert from 'node:assert/strict';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerPythonTools } from '../src/python/mcp.ts';
import { HEARTBEAT_INTERVAL_MS } from '../src/server/tool-heartbeat.ts';

// 2026-12-29: two python_execute calls ended `unknown` at exactly 240 s. The engine drops a silent MCP request there and
// restarts that clock on every progress notification, which only the OS tools were sending.
const REVISION = 'a'.repeat(64);
const CALLS = [
  ['python_execute', 'execute', { project: 'p', revision: REVISION, code: 'pass' }],
  ['python_environment_prepare', 'prepare', { project: 'p' }],
];
const settle = () => new Promise(resolve => setImmediate(resolve));

/** Python tools whose work stays pending until the test ends it; only setInterval (the heartbeat) runs on a fake clock. */
async function pendingTools(t, method) {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const work = Promise.withResolvers(), begun = Promise.withResolvers();
  const server = new McpServer({ name: 't', version: '1' }), client = new Client({ name: 'c', version: '1' });
  registerPythonTools(server, { runtime: { paths: { workspace: process.cwd() } }, [method]: () => { begun.resolve(); return work.promise; } });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  t.after(() => client.close());
  const sent = [];
  const send = a.send.bind(a);
  a.send = (message, options) => { if (message.method === 'notifications/progress') sent.push(message.params.progress); return send(message, options); };
  const beat = async () => { t.mock.timers.tick(HEARTBEAT_INTERVAL_MS); await settle(); };
  return { client, work, begun: begun.promise, beat, sent };
}

for (const [name, method, args] of CALLS) {
  test(`${name} reports progress while it works and stops when it ends`, async t => {
    const { client, work, begun, beat, sent } = await pendingTools(t, method);
    const received = [];
    const call = client.callTool({ name, arguments: args }, undefined, { onprogress: p => received.push(p.progress) });
    await begun;
    await beat(); await beat();
    assert.deepEqual(received, [1, 2]);
    work.resolve({ ok: true, stdout: 'done' });
    assert.notEqual((await call).isError, true);
    await beat();
    assert.deepEqual(sent, [1, 2], 'no progress after the result');
  });

  test(`${name} stops reporting when the work throws`, async t => {
    const { client, work, begun, beat, sent } = await pendingTools(t, method);
    const call = client.callTool({ name, arguments: args }, undefined, { onprogress: () => {} });
    await begun;
    await beat();
    work.reject(new Error('kernel lost'));
    assert.equal((await call).isError, true);
    await beat();
    assert.deepEqual(sent, [1]);
  });
}

test('no progress is sent to a caller that did not ask for it', async t => {
  const { client, work, begun, beat, sent } = await pendingTools(t, 'execute');
  const call = client.callTool({ name: 'python_execute', arguments: CALLS[0][2] });
  await begun;
  await beat();
  work.resolve({ ok: true, stdout: '' });
  await call;
  assert.deepEqual(sent, []);
});

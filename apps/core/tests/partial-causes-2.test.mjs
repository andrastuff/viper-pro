import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { parsePythonConfig } from '../src/config/python.ts';
import { PythonRuntime } from '../src/python/runtime.ts';
import { PythonWorkspace } from '../src/python/workspace.ts';
import { registerPythonTools } from '../src/python/mcp.ts';
import { registerArtifactTools } from '../src/artifacts/mcp.ts';
import { artifactSigner, publishArtifact } from '../src/artifacts/links.ts';
import { finalAnswerStop } from '../node_modules/viper-engine/dist/agent/runtime/outcome.js';

// 2026-12-24 bench hb3: two correct runs ended partial (script fixed and rerun; publish of files the user wanted in place).
async function connect(t, register) {
  const server = new McpServer({ name: 't', version: '1' }), client = new Client({ name: 'c', version: '1' });
  register(server);
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  t.after(() => client.close());
  return (name, args) => client.callTool({ name, arguments: args });
}
const temp = async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'viper-partial2-')));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })); // Windows can hold python.exe briefly
  return root;
};
/** Status the engine gives a run made of these tool results, one per step. */
function status(results, name = 'python_execute') {
  const reports = results.map((r, i) => ({ id: `c${i}`, name, tool: { serverId: 'os', name }, status: r.isError ? 'failed' : 'succeeded',
    ...(r.isError ? { failureCode: 'unknown' } : {}), recovery: r._meta?.['viper/recovery'] }));
  const history = results.map((_, i) => ({ id: `m${i}`, role: 'assistant', content: [], toolCalls: [{ id: `c${i}`, name, arguments: { step: i } }] }));
  return finalAnswerStop(reports, undefined, history).status;
}

test('python: a script that failed, was fixed and then succeeded no longer ends the run partial', { timeout: 180000 }, async t => {
  const root = await temp(t);
  const ws = new PythonWorkspace(new PythonRuntime(parsePythonConfig({}, false), root));
  t.after(() => ws.close());
  const { revision } = await ws.prepare('demo', []);
  const call = await connect(t, server => registerPythonTools(server, ws));
  const run = async (name, body, extra = {}) => {
    const file = `projects/demo/${name}`;
    await fs.writeFile(path.join(root, file), body);
    return call('python_execute', { project: 'demo', revision, file, expectedSha256: createHash('sha256').update(body).digest('hex'), ...extra });
  };
  const inline = code => call('python_execute', { project: 'demo', revision, code, keepKernel: false });
  const failed = await run('a.py', 'assert False, "left over"'), fixed = await run('a.py', 'print("ok")');
  assert.equal(failed.isError, true); assert.notEqual(fixed.isError, true);
  assert.equal(status([failed, fixed]), 'completed');
  assert.equal(status([fixed, failed]), 'partial', 'an earlier success proves nothing');
  assert.equal(status([failed, await run('b.py', 'print("ok")')]), 'partial', 'another script');
  assert.equal(status([failed, await run('a.py', 'print("ok")', { params: { dry: true } })]), 'partial', 'other params');
  assert.equal(status([failed, await inline('print("ok")')]), 'partial', 'inline code');
  assert.equal(status([await inline('assert False'), await inline('print("ok")')]), 'partial', 'inline code has no identity');
  const timedOut = await run('a.py', 'import time\ntime.sleep(30)', { timeoutMs: 1000 });
  assert.equal(timedOut.isError, true);
  assert.equal(status([timedOut, fixed]), 'partial', 'a timeout may have had an effect');
});

test('artifact_publish: existing files outside output/ are left in place, every other refusal stays an error', async t => {
  const root = await temp(t), outer = await temp(t);
  await fs.mkdir(path.join(root, 'output')); await fs.mkdir(path.join(root, 'projects/x'), { recursive: true });
  for (const file of ['projects/x/a.py', 'output/ok.txt', 'output/bad.exe']) await fs.writeFile(path.join(root, file), 'x');
  await fs.writeFile(path.join(outer, 'secret.txt'), 'x');
  const context = { workspaceId: 'w', actorId: 'a', root }, signer = artifactSigner(new Uint8Array(32));
  const call = await connect(t, server => registerArtifactTools(server, item => publishArtifact(signer, context, item)));
  const publish = (...paths) => call('artifact_publish', { paths });
  for (const file of ['projects/x/a.py', path.join(root, 'projects/x/a.py')]) {
    const left = await publish(file);
    assert.notEqual(left.isError, true, file);
    assert.deepEqual(left.structuredContent.downloads, []); assert.equal(left.structuredContent.errors.length, 1);
    assert.match(left.content[0].text, /Nothing was published.*copy them to output\//);
  }
  for (const paths of [['projects/x/none.py'], ['projects/x'], ['output/none.txt'], ['output/bad.exe'], [path.join(root, 'output/ok.txt')],
    [path.join(outer, 'secret.txt')], ['../secret.txt'], ['projects/x/a.py', 'output/none.txt']]) {
    assert.equal((await publish(...paths)).isError, true, paths.join());
  }
  const mixed = await publish('output/ok.txt', 'projects/x/a.py');
  assert.notEqual(mixed.isError, true);
  assert.equal(mixed.structuredContent.downloads.length, 1); assert.equal(mixed.structuredContent.errors.length, 1);
});

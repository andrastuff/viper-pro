import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerPythonTools } from '../src/python/mcp.ts';
import { PythonWorkspace } from '../src/python/workspace.ts';
import { createOsMcpServerInstance } from '../src/server/os-mcp-server.ts';
import { finalAnswerStop } from '../node_modules/viper-engine/dist/agent/runtime/outcome.js';

// 2026-12-30: two correct runs ended partial on a call that was refused before it did anything: python_execute without the
// current script hash, and the preview of a worktree removal while its HEAD was detached. The same work then succeeded.
async function connect(t, server) {
  const client = new Client({ name: 'c', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  t.after(() => client.close());
  return (name, args) => client.callTool({ name, arguments: args });
}
const temp = async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'viper-refusal-')));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return root;
};
/** Status the engine gives a run made of these tool results, one per step. */
function status(...results) {
  const reports = results.map((r, i) => ({ id: `c${i}`, name: 'tool', tool: { serverId: 'os', name: 'tool' }, status: r.isError ? 'failed' : 'succeeded',
    ...(r.isError ? { failureCode: 'unknown' } : {}), recovery: r._meta?.['viper/recovery'] }));
  return finalAnswerStop(reports, undefined, results.map((_, i) => ({ id: `m${i}`, role: 'assistant', content: [],
    toolCalls: [{ id: `c${i}`, name: 'tool', arguments: { step: i } }] }))).status;
}

test('python: a script refused for its hash is recovered only by a successful run of that script', async t => {
  const root = await temp(t), revision = 'a'.repeat(64), ran = [];
  await fs.mkdir(path.join(root, 'projects/demo'), { recursive: true });
  // The real workspace up to the refusal; only the environment and the kernel are replaced.
  const ws = Object.create(PythonWorkspace.prototype);
  Object.assign(ws, { runtime: { config: { enabled: true, timeoutMs: 1000, backend: 'native' }, paths: { workspace: root, runtimePath: async p => p, taskDirectory: async p => path.join(root, 'projects', p) } },
    abort: new AbortController(), pending: new Set(), environments: { require: async () => ({}) },
    kernels: { execute: async (_env, input) => { ran.push(input.code); return { ok: !input.code.includes('assert False'), stdout: '', stderr: '' }; } } });
  const server = new McpServer({ name: 't', version: '1' });
  registerPythonTools(server, ws);
  const call = await connect(t, server);
  const run = async (name, body, extra = {}) => {
    await fs.writeFile(path.join(root, 'projects/demo', name), body);
    return call('python_execute', { project: 'demo', revision, file: `projects/demo/${name}`, expectedSha256: createHash('sha256').update(body).digest('hex'), ...extra });
  };
  const missing = await run('a.py', 'print(1)', { expectedSha256: undefined }), stale = await run('a.py', 'print(1)', { expectedSha256: 'b'.repeat(64) });
  assert.deepEqual(ran, [], 'a refused script never starts');
  const passed = await run('a.py', 'print(1)');
  for (const refused of [missing, stale]) {
    assert.equal(refused.isError, true);
    assert.match(refused.content[0].text, /FILE_CONFLICT/);
    assert.equal(status(refused, passed), 'completed');
    assert.equal(status(passed, refused), 'partial', 'an earlier success proves nothing');
    assert.equal(status(refused, await run('b.py', 'print(1)')), 'partial', 'another script');
    assert.equal(status(refused, await run('a.py', 'print(1)', { params: { dry: true } })), 'partial', 'other params');
    assert.equal(status(refused, await run('a.py', 'assert False')), 'failed', 'the script itself fails');
    assert.equal(status(refused, passed, await run('a.py', 'assert False')), 'partial', 'a real failure stays visible');
  }
});

test('worktree removal: a refusal is recovered only when the same worktree is previewed or removed later', { timeout: 60000 }, async t => {
  const root = await temp(t), git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=F', '-c', 'user.email=f@localhost', ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: 'pipe' });
  git(root, 'init', '--quiet'); git(root, 'config', 'core.autocrlf', 'false'); await fs.writeFile(path.join(root, 'a.txt'), 'a\n'); git(root, 'add', '.'); git(root, 'commit', '--quiet', '-m', 'one');
  const call = await connect(t, createOsMcpServerInstance({ workspaceRoot: root }));
  const create = async () => (await call('os_git_worktree_create', { cwd: root, includeWorkingTree: false })).structuredContent;
  const remove = (tree, dryRun) => call('os_git_worktree_remove', { cwd: root, worktreeId: tree.id, dryRun });
  const tree = await create(), other = await create();
  git(tree.path, 'switch', '--quiet', '--detach');
  const refusedPreview = await remove(tree, true), refusedRemoval = await remove(tree, false);
  assert.equal(refusedPreview.isError, true); assert.equal(refusedRemoval.isError, true);
  assert.equal((await fs.stat(tree.path)).isDirectory(), true, 'a refusal removes nothing');
  const read = await call('os_git_worktree_list', { cwd: root }), otherRemoved = await remove(other, false);
  assert.notEqual(otherRemoved.isError, true);
  for (const refused of [refusedPreview, refusedRemoval]) {
    assert.equal(status(refused, read), 'partial', 'any other success proves nothing');
    assert.equal(status(refused, otherRemoved), 'partial', 'another worktree');
  }
  git(tree.path, 'switch', '--quiet', tree.branch);
  const preview = await remove(tree, true);
  assert.equal(status(refusedPreview, preview), 'completed');
  assert.equal(status(refusedRemoval, preview), 'partial', 'a preview does not remove');
  await fs.writeFile(path.join(tree.path, 'a.txt'), 'changed\n');
  const dirty = await remove(tree, false);
  assert.equal(dirty.isError, true, 'git itself refuses to drop changes');
  assert.equal(dirty._meta?.['viper/recovery'], undefined, 'this one had already started');
  git(tree.path, 'checkout', '--quiet', '--', 'a.txt');
  const removed = await remove(tree, false);
  assert.notEqual(removed.isError, true);
  assert.equal(status(refusedPreview, removed), 'completed');
  assert.equal(status(refusedRemoval, removed), 'completed');
  assert.equal(status(dirty, removed), 'partial');
});

import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { parsePythonConfig } from '../src/config/python.ts';
import { PythonRuntime } from '../src/python/runtime.ts';
import { PythonWorkspace } from '../src/python/workspace.ts';
import { registerPythonTools } from '../src/python/mcp.ts';
import { applySmartContext } from '../src/runtime/smart-context.ts';
import { formatted } from '../src/server/mcp-result-pipeline.ts';
import { PYTEST_MISSING } from '../src/tools/os/check-outcome.ts';
import { RECOVERY_META_KEY } from '../src/tools/os/recovery-evidence.ts';

// 2026-12-23 bench: correct runs ended partial on a missing pytest and on a script path relative to projects/<project>.
const check = (...checks) => formatted('os_project_check', { ok: false, cwd: '/w', checks });
const noPytest = { name: 'pytest', ok: false, skipped: PYTEST_MISSING };

test('a missing pytest is a skipped check, never a passed one', async () => {
  const only = await check(noPytest);
  assert.equal(only.isError, false);
  assert.equal(only.structuredContent.ok, false, 'nothing was verified');
  assert.match(only.structuredContent.note, /no test ran/);
  assert.equal(only.structuredContent.error, undefined);
  assert.equal((await check(noPytest, { name: 'typecheck', ok: true, exitCode: 0 })).isError, false);
});

test('other skipped, failed or interrupted checks stay failures', async () => {
  assert.equal((await check({ name: 'typecheck', ok: false, skipped: 'typescript is not installed' })).isError, true);
  assert.equal((await check(noPytest, { name: 'test', ok: false, skipped: 'provide tests' })).isError, true);
  assert.equal((await check(noPytest, { name: 'test', ok: false, exitCode: null, timedOut: true })).isError, true);
  assert.equal((await formatted('os_git_worktree_verify', { ok: false, checks: { checks: [noPytest] } })).isError, true, 'the worktree gate is unchanged');
});

test('python_execute names the right path when file was given relative to the project folder', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-script-'));
  const workspace = new PythonWorkspace(new PythonRuntime(parsePythonConfig({}, false), root));
  const server = new McpServer({ name: 'py', version: '1' }); registerPythonTools(server, workspace);
  const client = new Client({ name: 'py-test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b); await client.connect(a);
  t.after(async () => { await client.close(); await server.close(); await workspace.close(); await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }); // Windows can hold python.exe briefly
  const { structuredContent: env } = await client.callTool({ name: 'python_environment_prepare', arguments: { project: 'demo' } });
  await fs.mkdir(path.join(root, 'projects/demo/D4'), { recursive: true });
  await fs.writeFile(path.join(root, 'projects/demo/D4/solve.py'), 'print(1)');
  const run = file => client.callTool({ name: 'python_execute', arguments: { project: 'demo', revision: env.revision, file, expectedSha256: 'a'.repeat(64) } });
  const near = await run('D4/solve.py');
  assert.equal(near.isError, true);
  assert.equal(near.structuredContent.error.code, 'PATH_NOT_FOUND');
  assert.match(near.structuredContent.error.detail, /It exists at projects\/demo\/D4\/solve\.py/);
  assert.deepEqual(near._meta?.[RECOVERY_META_KEY], { notExecuted: true });
  assert.doesNotMatch((await run('D4/none.py')).structuredContent.error.detail, /It exists at/);
  const stale = await run('projects/demo/D4/solve.py');
  assert.equal(stale.isError, true, 'the hash check still applies');
  const evidence = stale._meta?.[RECOVERY_META_KEY];
  assert.equal(evidence?.notExecuted, undefined, 'an unrelated success must not clear it');
  assert.equal(evidence?.checks?.length, 1, 'only this script ending well does (refusal-evidence.test.mjs)');
});

const step = (id, name, args, output = '{"ok":true}') => [
  { id: `a${id}`, role: 'assistant', content: [], toolCalls: [{ id: `c${id}`, name, arguments: args }] },
  { id: `t${id}`, role: 'tool', toolCallId: `c${id}`, outcome: 'success', content: [{ type: 'text', text: output }] }];
const pending = messages => applySmartContext(messages).messages.filter(m => m.role === 'tool' && JSON.stringify(m.content).includes('[VERIFICATION PENDING]')).map(m => m.id);

test('running a script clears only that script from the unverified files', () => {
  const user = { id: 'u', role: 'user', content: [{ type: 'text', text: 'x' }] };
  const write = (id, file) => step(id, 'os_file_write', { path: file, content: 'x' });
  const ran = [user, ...write(1, 'projects/d/a.py'), ...step(2, 'python_execute', { file: 'projects/d/a.py' }), ...write(3, 'projects/d/b.py')];
  assert.deepEqual(pending(ran), ['t1', 't3'], 'a.py was cleared, so b.py starts a new episode');
  const failed = [user, ...write(1, 'projects/d/a.py'), ...step(2, 'python_execute', { file: 'projects/d/a.py' }, '{"ok":false}'), ...write(3, 'projects/d/b.py')];
  assert.deepEqual(pending(failed), ['t1']);
});

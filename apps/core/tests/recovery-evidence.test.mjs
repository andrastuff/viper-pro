import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createOsMcpServerInstance } from '../src/server/os-mcp-server.ts';
import { recoveryEvidenceOf, recoveryEvidenceOfError, withRecoveryEvidence, RECOVERY_META_KEY } from '../src/tools/os/recovery-evidence.ts';
import { NotAGitRepositoryError } from '../src/tools/os/tool-error.ts';
import { executeShell } from '../src/tools/os/shell.ts';
import { finalAnswerStop } from '../node_modules/viper-engine/dist/agent/runtime/outcome.js';

const shell = (command, extra = {}, cwd = 'app') => recoveryEvidenceOf('os_shell_exec', { exitCode: 1, ...extra }, { command, cwd }, '/work');
const only = evidence => { assert.equal(evidence?.checks?.length, 1); return evidence.checks[0]; };

test('the same verification gets the same ID from shell and os_project_check', () => {
  const id = only(shell('npm test'));
  for (const same of ['npm run test', ' npm  test 2>&1 ']) assert.equal(only(shell(same)), id, same);
  assert.equal(only(shell('cd app && npm test', {}, '.')), id);
  const check = value => recoveryEvidenceOf('os_project_check', { cwd: '/work/app', checks: [value] }, {}, '/work');
  assert.equal(only(check({ name: 'test', via: 'npm run test', ok: true })), id);
  assert.equal(only(check({ name: 'script:test', ok: true })), id);
  assert.equal(check({ name: 'test', via: 'npm run test', ok: false }), undefined);
  assert.equal(check({ name: 'test', ok: true }), undefined, 'a file subset is not the whole script');
});

test('another folder, script or argument is another verification', () => {
  const id = only(shell('npm test'));
  for (const other of [shell('npm test', {}, 'lib'), shell('npm run build'), shell('npm test -- one.test.js')]) assert.notEqual(only(other), id);
});

test('no ID when the exit status may hide a failure or the command is not a verification', () => {
  for (const command of ['npm test | tail -n 9', 'npm test || true', 'npm test; echo ok', 'npm test &', 'npm test && rm -rf x',
    'npm test\necho ok', 'npm test $(x)', 'npm run deploy', 'npm install', 'node build.mjs', 'npm test > out.txt']) {
    assert.equal(shell(command), undefined, command);
  }
  assert.equal(shell('npm test', { timedOut: true }), undefined);
  assert.equal(shell('npm test', { cancelled: true }), undefined);
});

test('a guard refusal is marked as not executed; a command that ran and failed is not', async () => {
  const refused = await executeShell('echo build && cat dist/bundle.json');
  assert.equal(refused.exitCode, 2);
  assert.deepEqual(recoveryEvidenceOf('os_shell_exec', refused, { command: refused.command }), { notExecuted: true });
  assert.equal(JSON.stringify(refused).includes('notExecuted'), false);
  const ran = await executeShell('exit 2');
  assert.equal(recoveryEvidenceOf('os_shell_exec', ran, { command: 'exit 2' }), undefined);
  assert.deepEqual(withRecoveryEvidence({ isError: true }, { notExecuted: true }), { isError: true, _meta: { [RECOVERY_META_KEY]: { notExecuted: true } } });
});

test('the evidence reaches the MCP client as private _meta, not as model-visible content', async (t) => {
  await fs.mkdir('artifacts', { recursive: true });
  const root = await fs.mkdtemp(path.resolve('artifacts/recovery-evidence-'));
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ name: 'x', scripts: { test: 'node -e "process.exit(3)"' } }));
  const server = createOsMcpServerInstance({ workspaceRoot: root, unrestricted: true });
  const client = new Client({ name: 'recovery-evidence-test', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); await fs.rm(root, { recursive: true, force: true }); });
  const call = command => client.callTool({ name: 'os_shell_exec', arguments: { command, cwd: root } });
  const refused = await call('echo a && cat package.json');
  assert.equal(refused.isError, true);
  assert.deepEqual(refused._meta?.[RECOVERY_META_KEY], { notExecuted: true });
  assert.equal(JSON.stringify([refused.content, refused.structuredContent]).includes('notExecuted'), false);
  const failed = await call('npm test');
  assert.equal(failed.isError, true);
  assert.equal(failed._meta?.[RECOVERY_META_KEY]?.checks?.length, 1);
  assert.equal((await call('exit 3'))._meta?.[RECOVERY_META_KEY], undefined);
});

test('a refused edit is recovered only by a later change of the same file', async (t) => {
  await fs.mkdir('artifacts', { recursive: true });
  const root = await fs.mkdtemp(path.resolve('artifacts/recovery-edit-'));
  await fs.writeFile(path.join(root, 'a.txt'), 'one\ntwo\n');
  await fs.writeFile(path.join(root, 'b.txt'), 'one\n');
  const server = createOsMcpServerInstance({ workspaceRoot: root, unrestricted: true });
  const client = new Client({ name: 'recovery-edit-test', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); await fs.rm(root, { recursive: true, force: true }); });
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    return { name, args, failed: result.isError === true, evidence: result._meta?.[RECOVERY_META_KEY], visible: JSON.stringify([result.content, result.structuredContent]) };
  };
  // One step per call, judged by the engine itself.
  const stop = (...calls) => finalAnswerStop(
    calls.map((item, i) => ({ id: `c${i}`, name: item.name, status: item.failed ? 'failed' : 'succeeded', ...(item.failed ? { failureCode: 'unknown' } : {}),
      tool: { serverId: 'os', name: item.name }, ...(item.evidence ? { recovery: item.evidence } : {}) })),
    { role: 'assistant', content: [] },
    calls.map((item, i) => ({ role: 'assistant', content: [], toolCalls: [{ id: `c${i}`, name: item.name, arguments: item.args }] })));

  const refused = await call('os_file_edit', { path: 'a.txt', target: 'missing', replacement: 'x' });
  assert.equal(refused.failed, true);
  const id = only(refused.evidence);
  assert.equal(refused.evidence.notExecuted, undefined, 'any later success would clear it');
  assert.equal(refused.visible.includes(id), false);
  const stale = await call('os_file_write', { path: 'a.txt', content: 'x', overwrite: true, expectedSha256: '0'.repeat(64) });
  assert.equal(stale.failed, true);
  assert.equal(only(stale.evidence), id, 'a stale revision is the same refusal');
  assert.equal(await fs.readFile(path.join(root, 'a.txt'), 'utf8'), 'one\ntwo\n');

  const read = await call('os_file_read', { path: 'a.txt' });
  const other = await call('os_file_edit', { path: 'b.txt', target: 'one', replacement: 'ONE' });
  const noop = await call('os_file_edit', { path: 'a.txt', target: 'one', replacement: 'one' });
  for (const item of [read, other, noop]) assert.equal(item.failed, false, item.visible);
  assert.equal(noop.evidence, undefined, 'an edit that changed nothing proves nothing');
  assert.deepEqual(stop(refused, read, other, noop), { status: 'partial', reason: 'tool_failures' });

  const redone = await call('os_file_edit', { path: path.join(root, 'a.txt'), target: 'one', replacement: 'ONE' });
  assert.equal(only(redone.evidence), id, 'relative and absolute path are the same file');
  assert.deepEqual(stop(refused, redone), { status: 'completed', reason: 'recovered_tool_failures' });
  assert.deepEqual(stop(redone, refused), { status: 'partial', reason: 'tool_failures' }, 'an earlier edit is no answer to the refusal');
  const rewritten = await call('os_file_write', { path: 'a.txt', content: 'new\n', overwrite: true });
  assert.deepEqual(stop(refused, rewritten), { status: 'completed', reason: 'recovered_tool_failures' });

  const absent = await call('os_file_edit', { path: 'nope.txt', target: 'a', replacement: 'b' });
  assert.equal(absent.failed, true);
  assert.equal(absent.evidence, undefined, 'only a conflict is labelled');
});

test('a git probe outside a repository is marked as not executed; other git errors and tools are not', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'recovery-norepo-'));
  const server = createOsMcpServerInstance({ workspaceRoot: root, unrestricted: true });
  const client = new Client({ name: 'recovery-norepo-test', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); await fs.rm(root, { recursive: true, force: true }); });
  const call = (name, args = {}) => client.callTool({ name, arguments: { cwd: root, ...args } });
  for (const name of ['os_git_status', 'os_git_checkpoint', 'os_git_diff']) {
    const result = await call(name);
    assert.equal(result.isError, true, name);
    assert.match(JSON.stringify(result.structuredContent), /not inside a git repository/, name);
    assert.deepEqual(result._meta?.[RECOVERY_META_KEY], { notExecuted: true }, name);
  }
  assert.equal(recoveryEvidenceOfError('os_git_rollback', new NotAGitRepositoryError()), undefined);
  assert.equal(recoveryEvidenceOfError('os_git_status', new Error('git command failed')), undefined);
});

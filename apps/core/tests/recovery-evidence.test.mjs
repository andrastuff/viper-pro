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

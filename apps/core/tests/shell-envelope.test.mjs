import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { compactShellEnvelope } from '../src/server/shell-envelope.ts';
import { createOsMcpServerInstance } from '../src/server/os-mcp-server.ts';

const full = { shell: 'powershell.exe', command: 'git status', stdout: 'clean', stderr: '', exitCode: 0, durationMs: 12,
  timedOut: false, cancelled: false, truncated: false };

test('compactShellEnvelope drops only values that carry no information', () => {
  assert.deepEqual(compactShellEnvelope('os_shell_exec', { command: 'git status' }, full),
    { stdout: 'clean', exitCode: 0, durationMs: 12 });
  const rewritten = compactShellEnvelope('os_shell_exec', { command: 'a && b' }, { ...full, command: 'a; b' });
  assert.equal(rewritten.command, 'a; b', 'a command that differs from the argument stays');
  const bad = compactShellEnvelope('os_shell_exec', { command: 'git status' },
    { ...full, stderr: 'fatal', exitCode: 1, timedOut: true, truncated: true, suggestion: 'x' });
  assert.equal(bad.stderr, 'fatal'); assert.equal(bad.timedOut, true); assert.equal(bad.truncated, true); assert.equal(bad.suggestion, 'x');
  const sandbox = compactShellEnvelope('sandbox_exec', { command: 'ls' }, { ...full, command: 'ls', engine: 'native', sandboxed: false });
  assert.equal(sandbox.sandboxed, false, 'native fallback warning stays'); assert.equal(sandbox.engine, 'native');
  assert.equal(sandbox.shell, 'powershell.exe');
  assert.equal(compactShellEnvelope('os_file_read', { command: 'x' }, full), full, 'other tools untouched');
  assert.equal(compactShellEnvelope('os_shell_exec', {}, null), null);
  assert.equal(full.command, 'git status', 'input is not mutated');
});

test('os_shell_exec over MCP returns the compact envelope and keeps failure semantics', async (t) => {
  const root = await fs.mkdtemp(path.resolve('artifacts/shell-envelope-'));
  const server = createOsMcpServerInstance({ workspaceRoot: root, unrestricted: true });
  const client = new Client({ name: 'shell-envelope-test', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  t.after(async () => { await client.close(); await server.close(); await fs.rm(root, { recursive: true, force: true }); });
  const ok = await client.callTool({ name: 'os_shell_exec', arguments: { command: 'echo viper-ok', cwd: root } });
  if (ok.isError && /approval|policy|disabled/i.test(JSON.stringify(ok.structuredContent))) { t.skip('shell not permitted in this harness'); return; }
  assert.equal(ok.isError, false);
  assert.match(ok.structuredContent.stdout, /viper-ok/);
  for (const key of ['command', 'shell', 'stderr', 'cancelled', 'timedOut', 'truncated']) assert.equal(key in ok.structuredContent, false, key);
  assert.equal(ok.structuredContent.exitCode, 0);
  const failed = await client.callTool({ name: 'os_shell_exec', arguments: { command: 'exit 3', cwd: root } });
  assert.equal(failed.isError, true);
  assert.equal(failed.structuredContent.exitCode, 3);
});

import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs/promises'; import path from 'node:path';
import { parseSandboxMode } from '../src/config/sandbox.ts';
import { workspaceIsolation } from '../src/sandbox/isolation.ts';
import { capabilityReport } from '../src/server/status-tool.ts';
import { permittedOsTool } from '../src/workspace/access.ts';
import { toolFailure } from '../src/server/tool-errors.ts';
import { dispatchOsTool } from '../src/tools/os/registry/index.ts';

test('sandbox mode: native preference is operator-only; normal-user runtime still requires containers', () => {
  assert.equal(parseSandboxMode({}, 'local'), 'native');
  assert.equal(parseSandboxMode({}, 'multiuser'), 'native');
  assert.equal(parseSandboxMode({ VIPER_SANDBOX_REQUIRE_DOCKER: 'true' }, 'local'), 'docker-required');
  assert.equal(parseSandboxMode({ VIPER_SANDBOX_REQUIRE_DOCKER: 'false' }, 'local'), 'native');
  assert.equal(parseSandboxMode({ VIPER_SANDBOX_MODE: 'docker-preferred' }, 'local'), 'docker-preferred');
  assert.throws(() => parseSandboxMode({ VIPER_SANDBOX_MODE: 'native', VIPER_SANDBOX_REQUIRE_DOCKER: 'true' }, 'multiuser'), /conflicts/);
  assert.throws(() => parseSandboxMode({ VIPER_SANDBOX_MODE: 'off' }, 'local'), /VIPER_SANDBOX_MODE/);
});

test('isolation matrix: ordinary users never fall back to a native host process', () => {
  const required = workspaceIsolation({ mode: 'docker-required', operator: true, dockerRunning: false });
  assert.deepEqual([required.requireDocker, required.engine], [true, 'unavailable']);
  assert.match(required.fix, /Docker Desktop/); assert.match(required.fix, /docker-preferred/);
  const fallback = workspaceIsolation({ mode: 'docker-preferred', operator: false, dockerRunning: false });
  assert.deepEqual([fallback.requireDocker, fallback.engine, fallback.role], [true, 'unavailable', 'user']);
  const contained = workspaceIsolation({ mode: 'docker-preferred', operator: false, dockerRunning: true });
  assert.deepEqual([contained.requireDocker, contained.engine], [true, 'docker']);
  const operator = workspaceIsolation({ mode: 'docker-preferred', operator: true, dockerRunning: true });
  assert.deepEqual([operator.requireDocker, operator.engine, operator.role], [false, 'native-workspace', 'operator']);
  assert.equal(workspaceIsolation({ mode: 'native', operator: false, dockerRunning: true }).engine, 'docker');
});

test('read-only diagnostics stay available to every role; host-wide views and shells stay operator-only', () => {
  for (const tool of ['os_info', 'os_system_stats']) assert.equal(permittedOsTool(tool, false), true, tool);
  for (const tool of ['os_process_list', 'os_net_stat', 'os_shell_exec']) assert.equal(permittedOsTool(tool, false), false, tool);
  assert.equal(permittedOsTool('os_shell_exec', true), true);
});

test('capability report never hides a tool silently: disabled tools carry a reason and how to enable them', () => {
  const user = capabilityReport(workspaceIsolation({ mode: 'docker-preferred', operator: false, dockerRunning: false }), false);
  assert.ok(user.tools.enabled.includes('os_system_stats'));
  const process = user.tools.disabled.find(tool => tool.name === 'os_process_list');
  assert.match(process.reason, /Operator role/); assert.match(process.enable, /granted by an admin/);
  const locked = capabilityReport(workspaceIsolation({ mode: 'docker-required', operator: true, dockerRunning: false }), true);
  const shell = locked.tools.disabled.find(tool => tool.name === 'os_shell_exec');
  assert.match(shell.reason, /containers required/); assert.match(shell.enable, /docker-preferred/);
  assert.ok(locked.tools.enabled.includes('os_system_stats'), 'diagnostics survive docker-required without Docker');
  const free = capabilityReport(workspaceIsolation({ mode: 'docker-preferred', operator: true, dockerRunning: false }), true);
  assert.equal(free.tools.disabled.length, 0, 'an operator on a local PC is not restricted');
});

test('SANDBOX_UNAVAILABLE names the policy, the fallback mode and the status tool', () => {
  const failure = toolFailure(new Error('Docker sandbox requested: native execution disabled by operator policy')).structuredContent.error;
  assert.equal(failure.code, 'SANDBOX_UNAVAILABLE');
  assert.match(failure.message, /Docker/); assert.match(failure.fix, /viper_status/);
  assert.match(failure.fix, /docker-preferred/);
});

test('operator native execution uses workspace cwd; user sandbox_info never claims native when refused', async () => {
  const root = await fs.mkdtemp(path.resolve('artifacts/sandbox-mode-'));
  try {
    const fallback = workspaceIsolation({ mode: 'docker-preferred', operator: true, dockerRunning: false });
    const ran = await dispatchOsTool('sandbox_exec', { command: 'echo viper', preferEngine: 'auto' }, { workspaceRoot: root, requireDocker: false, isolation: fallback });
    assert.equal(ran.engine, 'native'); assert.equal(ran.exitCode, 0); assert.match(ran.stdout, /viper/);
    await assert.rejects(dispatchOsTool('sandbox_exec', { command: 'echo x', cwd: '..' }, { workspaceRoot: root, requireDocker: false, isolation: fallback }));
    const info = await dispatchOsTool('sandbox_info', {}, { workspaceRoot: root, requireDocker: false, isolation: fallback });
    assert.equal(info.activeEngine, 'native'); assert.equal(info.nativeExecutionAllowed, true); assert.equal(info.mode, 'docker-preferred');
    const refused = workspaceIsolation({ mode: 'docker-required', operator: false, dockerRunning: false });
    const lockedInfo = await dispatchOsTool('sandbox_info', {}, { workspaceRoot: root, requireDocker: true, isolation: refused });
    assert.equal(lockedInfo.activeEngine, 'none'); assert.equal(lockedInfo.nativeExecutionAllowed, false); assert.ok(lockedInfo.fix);
    await assert.rejects(dispatchOsTool('os_shell_exec', { command: 'echo x' }, { workspaceRoot: root, requireDocker: true }), /Docker sandbox requested/);
  } finally { await fs.rm(root, { recursive: true, force: true }); }
});

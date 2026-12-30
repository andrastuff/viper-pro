// Auto-pitfall notes must read "If X, do Y"; grep -c = 0 and an unset git config key are normal results.
import assert from 'node:assert/strict';
import test from 'node:test';
import { distillPitfallRule } from '../src/runtime/proactive-context.ts';
import { benignExitNote } from '../src/tools/os/shell-exit.ts';
import { formatted } from '../src/server/mcp-result-pipeline.ts';

const args = '{"code":"import json, re, os\\nbase = 1"}';

test('a known error code becomes "If X, do Y" without pasted arguments', () => {
  const rule = distillPitfallRule('python_execute', 'KERNEL_UNAVAILABLE: The kernel no longer exists; its variables are lost. This does not', args);
  assert.match(rule, /^If python_execute fails with KERNEL_UNAVAILABLE: Retry WITHOUT kernelId/);
  assert.doesNotMatch(rule, /import json|use pattern/);
  assert.match(distillPitfallRule('progress_update', 'REVISION_CONFLICT: Record revision changed', args), /progress_read/);
});

test('an unknown tool name becomes a discovery instruction', () => {
  const rule = distillPitfallRule('execute', 'not_found: Unknown tool: extclaudflare__execute', args);
  assert.match(rule, /^If a call fails with "Unknown tool: extclaudflare__execute", .*viper__search_tools/);
  assert.doesNotMatch(rule, /import json/);
});

test('no lesson when only a generic error and raw arguments are available', () => {
  for (const error of ['External MCP result. Error: Unexpected token', 'INVALID_ARGUMENTS: Arguments do not match this capability.', 'PYTHON_ERROR: boom']) {
    assert.equal(distillPitfallRule('x', error, args), undefined, error);
  }
  assert.match(distillPitfallRule('os_shell_exec', 'Unexpected && token', 'Replaced && with ;'), /^If os_shell_exec fails with "Unexpected && token": Replaced && with ;/);
});

const r = (stdout, extra = {}) => ({ exitCode: 1, stdout, stderr: '', timedOut: false, truncated: false, ...extra });
const normal = (command, stdout, platform = 'win32') => assert.ok(benignExitNote(command, r(stdout), platform), command);
const failure = (command, stdout, extra, platform = 'win32') => assert.equal(benignExitNote(command, r(stdout, extra), platform), undefined, command);

test('grep -c that printed 0 is normal, locally and over ssh', () => {
  normal('cd D:\\app; git log --oneline | grep -c zzz', '0\r\n');
  normal('ssh -o BatchMode=yes root@10.0.0.1 "grep -ciE \'error|denied\' /var/log/x"', '0\n');
  normal("@'\necho '== errors'\ndocker logs app 2>&1 | grep -ciE \"error|denied\"\n'@ | ssh -o ConnectTimeout=15 root@10.0.0.1 \"tr -d '\\r' | bash -s\" 2>&1", '== errors\r\n0\r\n');
  normal("$s = @'\ngrep -c foo /etc/hosts\n'@\n$s | ssh root@10.0.0.1 'bash -s'", '0\n');
});

test('git config reading an unset key is normal on both platforms', () => {
  for (const platform of ['win32', 'linux']) {
    normal("'hooks:'; git config core.hooksPath", 'hooks:\n', platform);
    normal('git -C repo config --global --get user.email', '', platform);
  }
});

test('anything else stays a failure', () => {
  failure('grep -c foo a', '3\n');
  failure('grep foo a', '0\n');
  failure('npm test; echo 0', '0\n');
  failure('grep -c foo a; npm test', '0\n');
  failure('grep -c foo a', '0\n', { stderr: 'boom' });
  failure('grep -c foo a', '0\n', { exitCode: 2 });
  failure('grep -c foo a', '0\n', { truncated: true });
  failure('ssh root@h "npm test"', '0\n');
  failure('ssh root@h "set -e; false; grep -c a b"', '0\n');
  failure("@'\nnpm test\n'@ | ssh root@h 'bash -s'", '0\n');
  failure("@'\ngrep -c a b\n'@ | ssh root@h 'bash -s'; npm test", '0\n');
  failure('npm test # ; git config x.y', '');
  failure('git config x.y C:\\tmp\\; npm test', '');
  failure('git config user.name someone', '');
  failure('git config x.y 2>&1', '');
  failure('git config core.hooksPath; npm test', '');
  failure('git commit -m "git config x.y"', '');
});

test('formatted(): the two normal cases are successes with a note', async () => {
  const ok = await formatted('os_shell_exec', r(''), undefined, { command: 'git config core.hooksPath' });
  assert.equal(ok.isError, false);
  assert.match(ok.structuredContent.note, /not a failure/);
});

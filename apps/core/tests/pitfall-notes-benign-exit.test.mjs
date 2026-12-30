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

test('VP-00.3 B1: normal answers at the end of a literal ssh bash -s script (13 controls: 2 pass, 11 fail)', async () => {
  const sshLs = "$s = @'\necho \"== klien\"; ss -tnH | wc -l\necho \"== sesi\"; who; ls -ld /home/apps 2>/dev/null\n'@\n"
    + "$s | ssh -o BatchMode=yes -o ConnectTimeout=15 core \"tr -d '\\r' | bash -s\" 2>&1";
  const sshGrep = "'for c in a b; do echo \"== $c\"; docker exec $c sh -c \"echo (ok)\"; done; "
    + "echo \"== error ppob\"; docker logs --since 5m app 2>&1 | grep -ciE \"error|denied\"' "
    + "| ssh -o BatchMode=yes root@10.0.0.1 \"tr -d '\\r' | bash -s\" 2>&1";

  // 1-2: Two accepted controls (ls ... 2>/dev/null exit 2, and ... | grep -c exit 1 with 0, marker printed on same line).
  assert.ok(benignExitNote(sshLs, r('== klien\n0\n== sesi\nroot pts/0\n', { exitCode: 2 }), 'win32'));
  assert.ok(benignExitNote(sshGrep, r('== a\nok\n== b\nok\n== error ppob\n0\n', { exitCode: 1 }), 'win32'));
  const formattedLs = await formatted('os_shell_exec', r('== klien\n0\n== sesi\n', { exitCode: 2 }), undefined, { command: sshLs });
  assert.equal(formattedLs.isError, false);
  assert.match(formattedLs.structuredContent.note, /not a failure/);

  // 3-13: Eleven controls that must remain failures.
  // (3) galat sintaks (both malformed bash on the line and bash syntax error text merged via 2>&1)
  failure("@'\necho \"== sesi\"; ;; ls -ld /home/apps 2>/dev/null\n'@ | ssh core 'bash -s' 2>&1", '== sesi\n', { exitCode: 2 });
  failure(sshLs, '== sesi\nbash: line 3: syntax error near unexpected token `;\'\n', { exitCode: 2 });
  // (4) set -e (or pipefail / trap)
  failure("@'\nset -e\necho \"== sesi\"; who; ls -ld /home/apps 2>/dev/null\n'@ | ssh core 'bash -s' 2>&1", '== sesi\n', { exitCode: 2 });
  failure("@'\nset -o pipefail\necho \"== err\"; docker logs app | grep -c err\n'@ | ssh core 'bash -s' 2>&1", '== err\n0\n', { exitCode: 1 });
  // (5) penanda tidak tercetak
  failure(sshLs, '== klien\n0\n', { exitCode: 2 });
  failure("@'\necho \"== err\"; docker logs app 2>&1 | grep -c err\n'@ | ssh core 'bash -s' 2>&1", '0\n', { exitCode: 1 });
  // (6) ls tanpa pembungkam 2>/dev/null
  failure("@'\necho \"== sesi\"; ls -ld /home/apps\n'@ | ssh core 'bash -s' 2>&1", '== sesi\n', { exitCode: 2 });
  // (7) perintah lain di akhir
  failure("@'\necho \"== sesi\"; ls -ld /home/apps 2>/dev/null; docker inspect missing 2>/dev/null\n'@ | ssh core 'bash -s' 2>&1", '== sesi\n', { exitCode: 2 });
  // (8) && sebelum ls
  failure("@'\necho \"== sesi\"; cd /tmp && ls -ld /home/apps 2>/dev/null\n'@ | ssh core 'bash -s' 2>&1", '== sesi\n', { exitCode: 2 });
  // (9) waktu habis
  failure(sshLs, '== klien\n0\n== sesi\n', { exitCode: 2, timedOut: true });
  // (10) ssh putus
  failure(sshLs, '== klien\n0\n== sesi\n', { exitCode: 255 });
  failure(sshLs, '== klien\n0\n== sesi\nssh: connect to host core port 22: Connection reset\n', { exitCode: 2 });
  // (11) hitungan bukan nol
  failure(sshGrep, '== a\n== b\n== error ppob\n4\n', { exitCode: 1 });
  // (12) perintah PowerShell sesudah ssh
  failure(`${sshLs}; npm test`, '== klien\n0\n== sesi\n', { exitCode: 2 });
  // (13) exit setelah penanda
  failure("@'\necho \"== sesi\"; exit 2; ls -ld /home/apps 2>/dev/null\n'@ | ssh core 'bash -s' 2>&1", '== sesi\n', { exitCode: 2 });
  failure("@'\necho \"== sesi\"; ls -ld /home/apps 2>/dev/null; exit 2\n'@ | ssh core 'bash -s' 2>&1", '== sesi\n', { exitCode: 2 });
});

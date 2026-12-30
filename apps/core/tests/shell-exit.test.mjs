// Exit 1 from a predicate program (grep/diff/test) is a normal result; every ambiguous or real failure must stay a failure.
import assert from 'node:assert/strict';
import test from 'node:test';
import { isPredicateExit } from '../src/tools/os/shell-exit.ts';
import { formatted } from '../src/server/mcp-result-pipeline.ts';

const r = (extra = {}) => ({ exitCode: 1, stdout: 'x', stderr: '', timedOut: false, truncated: false, ...extra });
const yes = c => assert.equal(isPredicateExit(c, r(), 'linux'), true, c);
const no = (c, extra) => assert.equal(isPredicateExit(c, r(extra), 'linux'), false, c);

test('predicate programs ending the command are normal exits', () => {
  yes('grep -rn foo src');
  yes('cd /tmp; grep -c foo file');
  yes('echo start\ngrep foo file');
  yes('ls | grep foo');
  yes('diff a b');
  yes('/usr/bin/diff -u a b');
  yes('LC_ALL=C grep -q "a;b" f');
  yes('test -f /nope');
  yes('[ -n "$(true)" ]'.replace('$(true)', 'x'));
  yes('rg "a && b" src');
  yes('cd /srv/app && grep -c foo file');
  yes('cd /srv/app && ls | grep foo');
  yes('cd /srv/app && git status --short; ls -t | head -8; grep -n foo a');
  yes('test -f a && echo ada || echo tidak; grep foo b');
});

test('real failures and ambiguous statuses stay failures', () => {
  no('npm test');
  no('node --test tests/a.test.mjs; grep ok out.log | head -1; false');
  no('grep foo a && grep bar b');
  no('grep foo a || exit 1');
  no('set -e; grep foo a');
  no('set -o errexit; test -f a; grep foo b');
  no('set -ue; grep foo a');
  no('bash -e -c "test -f a; grep foo b"');
  no('sh -ec "grep foo b"');
  no('set -o pipefail; cat f | grep foo');
  no('for f in *.ts; do grep -q x "$f"; done');
  no('echo $(grep foo a)');
  no('npm test && grep foo a');
  no('npm test &&\n grep foo a');
  no('npm test && ls | grep foo');
  no('cd /x 2>/dev/null && grep foo a');
  no('npm test || exit 1; grep foo a');
  no('if ! npm test; then exit 1; fi; grep foo a');
  no('grep foo a; npm test');
  no('cat > f <<EOF\nx\nEOF\ngrep foo f');
  no('(grep foo a)');
  no('grep foo a', { stderr: 'grep: a: No such file or directory' });
  no('grep foo a', { exitCode: 2 });
  no('grep foo a', { exitCode: 0 });
  no('grep foo a', { timedOut: true });
  no('grep foo a', { truncated: true });
  no('grep foo a', { cancelled: true });
  assert.equal(isPredicateExit('grep foo a', r(), 'win32'), false);
});

test('formatted(): os_shell_exec predicate exit is a success with a note; other tools and real failures are unchanged', async () => {
  // formatted() judges by the host shell: under PowerShell a failed grep stays a failure.
  const posix = process.platform !== 'win32';
  const ok = await formatted('os_shell_exec', r(), undefined, { command: 'grep nomatch f' });
  assert.equal(ok.isError, !posix);
  assert.equal(ok.structuredContent.exitCode, 1);
  if (posix) assert.match(ok.structuredContent.note, /not a failure/);
  else assert.equal(ok.structuredContent.note, undefined);
  const bad = await formatted('os_shell_exec', r(), undefined, { command: 'npm test' });
  assert.equal(bad.isError, true);
  assert.equal(bad.structuredContent.error.code, 'COMMAND_FAILED');
  const other = await formatted('os_grep', r(), undefined, { command: 'grep nomatch f' });
  assert.equal(other.isError, true);
});

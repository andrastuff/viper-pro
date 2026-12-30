import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parsePythonConfig } from '../src/config/python.ts';
import { PythonRuntime } from '../src/python/runtime.ts';
import { PythonWorkspace } from '../src/python/workspace.ts';
import { executeShell } from '../src/tools/os/shell.ts';
import { isCheckIntoTail, recoveryEvidenceOf } from '../src/tools/os/recovery-evidence.ts';

// 2026-12-23 bench: correct runs ended partial on sys.exit(0), a data path relative to the workspace root, and `npm test | tail`.
test('python: sys.exit(0) succeeds, other exits fail, a misplaced data path is named', { timeout: 180000 }, async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'viper-partial-')));
  const ws = new PythonWorkspace(new PythonRuntime(parsePythonConfig({}, false), root));
  t.after(async () => { await ws.close(); await fs.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }); // Windows can hold python.exe briefly
  const env = await ws.prepare('demo', []);
  assert.match(env.pathHint, /relative paths inside the code/);
  const run = code => ws.execute({ project: 'demo', revision: env.revision, code, keepKernel: false });
  for (const code of ['import sys\nprint("ok")\nsys.exit(0)', 'import sys\nprint("ok")\nsys.exit()']) {
    const done = await run(code);
    assert.equal(done.ok, true, code); assert.equal(done.stdout, 'ok\n'); assert.equal(done.stderr, '');
  }
  for (const code of ['import sys\nsys.exit(1)', 'import sys\nsys.exit("bad")', 'raise ValueError(0)']) assert.equal((await run(code)).ok, false, code);
  await fs.mkdir(path.join(root, 'projects/other'), { recursive: true });
  const data = path.join(root, 'projects/other/data.json');
  await fs.writeFile(data, '{}');
  const wrong = await run('open("projects/other/data.json")');
  assert.equal(wrong.ok, false);
  assert.ok(wrong.hint?.includes(data), wrong.hint);
  assert.equal((await run('open("projects/other/none.json")')).hint, undefined);
  assert.equal((await run(`open(${JSON.stringify(data)})`)).ok, true, 'the named path works');
});

test('only one plain check piped into tail qualifies', () => {
  for (const command of ['npm test | tail', 'npm test 2>&1 | tail -n 12', 'cd app && npm test 2>&1 | tail -20']) assert.equal(isCheckIntoTail(command), true, command);
  for (const command of ['npm test | head -5', 'npm test | grep ok', 'npm test | tail -n 5; echo ok', 'npm test || true | tail', 'npm test | tee x | tail', 'npm test | tail -f x', 'npm test', 'ls | tail']) {
    assert.equal(isCheckIntoTail(command), false, command);
  }
});

test('check | tail reports the verdict of the check and shares its ID', { skip: process.platform === 'win32' }, async t => {
  const cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-tail-'));
  t.after(() => fs.rm(cwd, { recursive: true, force: true }));
  const script = body => fs.writeFile(path.join(cwd, 'package.json'), JSON.stringify({ name: 'x', scripts: { test: `node -e "${body}"` } }));
  const run = async command => {
    const result = await executeShell(command, { cwd });
    return { result, ids: recoveryEvidenceOf('os_shell_exec', result, { command, cwd })?.checks };
  };
  await script('console.log(1);process.exit(3)');
  const failed = await run('npm test 2>&1 | tail -n 12');
  assert.notEqual(failed.result.exitCode, 0, 'a failing test is no longer hidden by tail');
  await script('console.log(1)');
  const passed = await run('npm test 2>&1 | tail -n 12');
  assert.equal(passed.result.exitCode, 0);
  assert.equal(failed.ids?.length, 1);
  assert.deepEqual(passed.ids, failed.ids);
  assert.deepEqual((await run('npm test')).ids, failed.ids);
  assert.equal((await run('npm test | head -n 50')).ids, undefined);
});

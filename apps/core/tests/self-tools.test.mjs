import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os';
import { execFileSync } from 'node:child_process'; import { createHash } from 'node:crypto';
import { writeFileAtomic, editFilePrecision, readFileChunk } from '../src/tools/os/filesystem.ts';
import { parseTsc, parseTap } from '../src/tools/os/project-check.ts';
import { gitCheckpoint, gitDiff, gitRollback, gitStatus } from '../src/tools/os/git.ts';
import { toolFailure } from '../src/server/tool-errors.ts';
import { OS_REGISTRY } from '../src/tools/os/index.ts';

const sha = text => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');
const temp = prefix => fs.mkdtemp(path.join(os.tmpdir(), prefix));

test('write returns sha256 usable as expectedSha256 without re-reading', async () => {
  const dir = await temp('viper-w-'); const file = path.join(dir, 'a.ts');
  try {
    const written = await writeFileAtomic({ path: file, content: 'a\nb\nc\n' });
    assert.equal(written.sha256, sha('a\nb\nc\n')); assert.equal(written.totalLines, 3);
    assert.equal((await readFileChunk({ path: file })).sha256, written.sha256);
    const edited = await editFilePrecision({ path: file, target: 'b', replacement: 'B', expectedSha256: written.sha256 });
    assert.equal(edited.sha256, sha('a\nB\nc\n')); assert.match(edited.snippets[0].text, /2\| B/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('batch edits are sequential, atomic and report precise failure detail', async () => {
  const dir = await temp('viper-e-'); const file = path.join(dir, 'b.ts');
  try {
    await writeFileAtomic({ path: file, content: 'import a from "a";\r\nconst x = 1;\r\nconst y = 2;\r\n' });
    const ok = await editFilePrecision({ path: file, edits: [
      { target: 'import a from "a";', replacement: 'import a from "a";\nimport b from "b";' },
      { target: 'const x = 1;', replacement: 'const x = 10;' },
      { target: 'const', replacement: 'let', replaceAll: true }] });
    assert.equal(ok.replacementsCount, 4); assert.equal(ok.unchanged, false);
    const after = await fs.readFile(file, 'utf8');
    assert.equal(after, 'import a from "a";\r\nimport b from "b";\r\nlet x = 10;\r\nlet y = 2;\r\n'); // CRLF preserved
    assert.equal(ok.sha256, sha(after)); assert.ok(ok.snippets.length >= 1);
    await assert.rejects(editFilePrecision({ path: file, edits: [{ target: 'let x', replacement: 'var x' }, { target: 'missing', replacement: 'z' }] }),
      error => { assert.match(error.detail, /Edit 2 of 2: target matched 0 time/); return true; });
    assert.equal(await fs.readFile(file, 'utf8'), after, 'failed batch must not write anything');
    const failure = toolFailure(Object.assign(new Error('x'), {}));
    assert.equal(failure.structuredContent.error.detail, undefined);
    let caught; try { await editFilePrecision({ path: file, target: 'let', replacement: 'q' }); } catch (error) { caught = error; }
    const mapped = toolFailure(caught); assert.equal(mapped.structuredContent.error.code, 'FILE_CONFLICT');
    assert.match(mapped.structuredContent.error.detail, /matched 2 time/); assert.match(mapped.content[0].text, /Detail:/);
    await assert.rejects(editFilePrecision({ path: file, target: 'a', edits: [{ target: 'a', replacement: 'b' }] }), /Invalid edit parameters/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('line-range edit replaces, inserts and deletes whole lines', async () => {
  const dir = await temp('viper-l-'); const file = path.join(dir, 'c.txt');
  try {
    await writeFileAtomic({ path: file, content: 'one\ntwo\nthree\nfour' });
    await editFilePrecision({ path: file, startLine: 2, endLine: 3, replacement: 'TWO\nTHREE\nTHREE-B\n' });
    assert.equal(await fs.readFile(file, 'utf8'), 'one\nTWO\nTHREE\nTHREE-B\nfour');
    const inserted = await editFilePrecision({ path: file, startLine: 1, endLine: 0, replacement: 'zero' });
    assert.equal(await fs.readFile(file, 'utf8'), 'zero\none\nTWO\nTHREE\nTHREE-B\nfour'); assert.match(inserted.snippets[0].text, /1\| zero/);
    await editFilePrecision({ path: file, startLine: 6, endLine: 6, replacement: '' });
    assert.equal(await fs.readFile(file, 'utf8'), 'zero\none\nTWO\nTHREE\nTHREE-B');
    await assert.rejects(editFilePrecision({ path: file, startLine: 9, replacement: 'x' }), /Invalid edit parameters/);
    const same = await editFilePrecision({ path: file, startLine: 1, replacement: 'zero' }); assert.equal(same.unchanged, true);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('tsc and TAP parsers produce structured diagnostics', () => {
  const tsc = 'src/a.ts(12,5): error TS2322: Type \'string\' is not assignable to type \'number\'.\n  Extra context line.\nsrc\\b.ts(1,1): error TS2307: Cannot find module \'x\'.';
  const d = parseTsc(tsc); assert.equal(d.length, 2);
  assert.deepEqual({ ...d[0], message: undefined }, { file: 'src/a.ts', line: 12, column: 5, code: 'TS2322', message: undefined });
  assert.match(d[0].message, /Extra context line/); assert.equal(d[1].file, 'src/b.ts');
  const tap = 'TAP version 13\nnot ok 1 - adds numbers\n  ---\n  error: |-\n    Expected values to be strictly equal:\n    1 !== 2\n  location: \'file.mjs:3:1\'\n  ...\nok 2 - other\n# tests 2\n# pass 1\n# fail 1\n';
  const parsed = parseTap(tap); assert.equal(parsed.summary.fail, 1); assert.equal(parsed.summary.pass, 1);
  assert.equal(parsed.failures[0].name, 'adds numbers'); assert.match(parsed.failures[0].detail, /1 !== 2/);
});

test('git checkpoint/diff/rollback never touch HEAD, branch or index and are reversible', { timeout: 120000 }, async () => {
  const dir = await temp('viper-g-'); const run = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: dir, encoding: 'utf8' });
  try {
    run('init', '-q'); await fs.writeFile(path.join(dir, '.gitignore'), '.env\n'); await fs.writeFile(path.join(dir, 'a.txt'), 'v1\n');
    run('add', '-A'); run('commit', '-qm', 'init'); const head = run('rev-parse', 'HEAD').trim();
    await fs.writeFile(path.join(dir, 'a.txt'), 'v2\n'); await fs.writeFile(path.join(dir, '.env'), 'SECRET=1\n');
    const cp = await gitCheckpoint({ cwd: dir, label: 'Before Edit!' }); assert.match(cp.name, /^before-edit-\d{8}-\d{6}$/);
    assert.equal(run('ls-tree', '-r', '--name-only', cp.commit).includes('.env'), false, 'ignored secrets are never captured');
    await fs.writeFile(path.join(dir, 'a.txt'), 'broken\n'); await fs.writeFile(path.join(dir, 'new.txt'), 'added\n');
    const diff = await gitDiff({ cwd: dir, base: cp.name });
    assert.deepEqual(diff.files.map(f => f.status + f.path).sort(), ['Aa.txt'.replace('A', 'M'), 'Anew.txt'].sort());
    const status = await gitStatus({ cwd: dir }); assert.equal(status.checkpoints[0].name, cp.name);
    const dry = await gitRollback({ cwd: dir, checkpoint: cp.name, dryRun: true });
    assert.deepEqual(dry.wouldRestore, ['a.txt']); assert.deepEqual(dry.addedSinceCheckpoint, ['new.txt']);
    assert.equal(await fs.readFile(path.join(dir, 'a.txt'), 'utf8'), 'broken\n', 'dry run changes nothing');
    const rolled = await gitRollback({ cwd: dir, checkpoint: cp.name, removeAdded: true });
    assert.equal(await fs.readFile(path.join(dir, 'a.txt'), 'utf8'), 'v2\n'); await assert.rejects(fs.stat(path.join(dir, 'new.txt')));
    assert.equal(await fs.readFile(path.join(dir, '.env'), 'utf8'), 'SECRET=1\n', 'ignored files untouched');
    assert.equal(run('rev-parse', 'HEAD').trim(), head, 'HEAD unchanged'); assert.match(run('status', '--porcelain'), /^ M a\.txt/m);
    await gitRollback({ cwd: dir, checkpoint: rolled.safetyCheckpoint, removeAdded: true });
    assert.equal(await fs.readFile(path.join(dir, 'a.txt'), 'utf8'), 'broken\n'); assert.equal(await fs.readFile(path.join(dir, 'new.txt'), 'utf8'), 'added\n');
    await assert.rejects(gitRollback({ cwd: dir, checkpoint: '--help' }), /Invalid git revision/);
    await assert.rejects(gitDiff({ cwd: dir, paths: ['../outside'] }), /Invalid git path/);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('new tools are registered with correct read-only flags', () => {
  const flags = Object.fromEntries(OS_REGISTRY.map(tool => [tool.name, tool.readOnly]));
  assert.deepEqual([flags.os_project_check, flags.os_git_status, flags.os_git_diff, flags.os_git_checkpoint, flags.os_git_rollback], [false, true, true, false, false]);
});

test('pytest, vitest and eslint parsers produce structured diagnostics and skip cleanly when missing', async () => {
  const { parsePytest, parseVitest, parseEslint } = await import('../src/tools/os/project-check-parsers.ts');
  const { projectCheck } = await import('../src/tools/os/project-check.ts');
  const py = parsePytest('FAILED tests/test_math.py::test_add - AssertionError: 1 != 2\n=== 1 failed, 3 passed in 0.12s ===');
  assert.equal(py.summary.failed, 1); assert.equal(py.summary.passed, 3);
  assert.equal(py.failures[0].name, 'tests/test_math.py::test_add');

  const vt = parseVitest(JSON.stringify({
    numTotalTests: 2, numPassedTests: 1, numFailedTests: 1,
    testResults: [{ name: 'a.test.ts', assertionResults: [{ fullName: 'adds', status: 'failed', failureMessages: ['boom'] }] }],
  }));
  assert.equal(vt.summary.fail, 1); assert.equal(vt.failures[0].name, 'adds');

  const es = parseEslint(JSON.stringify([{ filePath: 'src\\x.ts', messages: [{ line: 4, column: 2, severity: 2, ruleId: 'no-unused-vars', message: 'unused' }] }]));
  assert.deepEqual(es[0], { file: 'src/x.ts', line: 4, column: 2, code: 'no-unused-vars', message: 'unused' });

  const dir = await temp('viper-chk-');
  try {
    const res = await projectCheck({ cwd: dir, checks: ['typecheck', 'vitest', 'lint'] });
    assert.equal(res.ok, false);
    assert.match(String(res.checks[0].skipped), /tsconfig\.json/);
    assert.match(String(res.checks[1].skipped), /vitest/);
    assert.match(String(res.checks[2].skipped), /eslint/);

    await fs.writeFile(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { strict: true, noEmit: true }, include: ['*.ts'] }));
    await fs.writeFile(path.join(dir, 'ok.ts'), 'export const value: number = 1;\n');
    const clean = await projectCheck({ cwd: dir, checks: ['typecheck'] });
    assert.equal(clean.ok, true);
    await fs.writeFile(path.join(dir, 'ok.ts'), 'export const value: number = "oops";\n');
    const broken = await projectCheck({ cwd: dir, checks: ['typecheck'] });
    assert.equal(broken.ok, false);
    assert.equal(broken.checks[0].diagnostics[0].code, 'TS2322');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

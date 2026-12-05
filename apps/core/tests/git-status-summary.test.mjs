import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os'; import { execFileSync } from 'node:child_process';
import { gitStatus, gitVerifyRevision } from '../src/tools/os/git.ts';

// PLAN 12.6: os_git_status is compact by default so a big working tree does not flood the context.
test('git status summarizes counts per status with the first 30 paths; summary=false lists up to 200', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-gs-'));
  try {
    const git = (...args) => execFileSync('git', args, { cwd: dir });
    git('init', '-q'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't');
    assert.deepEqual(await gitVerifyRevision(dir, 'HEAD'), { found: false });
    await fs.writeFile(path.join(dir, 'tracked.txt'), 'a\n'); git('add', '.'); git('commit', '-qm', 'init');
    assert.deepEqual(await gitVerifyRevision(dir, 'HEAD'), { found: true, commit: git('rev-parse', 'HEAD').toString().trim() });
    assert.deepEqual(await gitVerifyRevision(dir, '--help'), { found: false });
    await fs.writeFile(path.join(dir, 'tracked.txt'), 'b\n');
    for (let i = 0; i < 40; i++) await fs.writeFile(path.join(dir, `new-${String(i).padStart(2, '0')}.txt`), 'x\n');

    const compact = await gitStatus({ cwd: dir });
    assert.equal(compact.changedCount, 41);
    assert.deepEqual(compact.counts, { modified: 1, untracked: 40 });
    assert.equal(compact.changes.length, 30); assert.equal(compact.truncated, true);

    const full = await gitStatus({ cwd: dir, summary: false });
    assert.equal(full.changes.length, 41); assert.equal(full.truncated, false);
  } finally { await fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }).catch(() => undefined); }
});

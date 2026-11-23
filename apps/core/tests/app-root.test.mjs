import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os';
import { appPath, appRoot, firstExisting } from '../src/config/app-root.ts';

// PLAN-MONOREPO 2a: app data follows VIPER_PRO_WORKSPACE_ROOT, never the cwd (core will run from apps/core).
test('app paths follow VIPER_PRO_WORKSPACE_ROOT; the cwd is only a fallback', async () => {
  const before = process.env.VIPER_PRO_WORKSPACE_ROOT; const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-root-'));
  try {
    assert.equal(appRoot({}, os.tmpdir()), path.resolve(os.tmpdir()), 'outside a monorepo the cwd is the fallback');
    process.env.VIPER_PRO_WORKSPACE_ROOT = root;
    assert.equal(appRoot(), root); assert.equal(appPath('artifacts'), path.join(root, 'artifacts'));
    await fs.writeFile(path.join(root, '.env'), 'X=1');
    assert.equal(firstExisting('.env'), path.join(root, '.env'), 'the app root .env wins over the cwd');
    assert.equal(firstExisting('package.json'), path.resolve('package.json'), 'falls back to the cwd');
    assert.equal(firstExisting('missing.file'), undefined);
  } finally {
    if (before === undefined) delete process.env.VIPER_PRO_WORKSPACE_ROOT; else process.env.VIPER_PRO_WORKSPACE_ROOT = before;
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('without VIPER_PRO_WORKSPACE_ROOT, running from <repo>/apps/core uses the monorepo root, elsewhere the cwd', async () => {
  const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-mono-'));
  try {
    await fs.mkdir(path.join(repo, 'apps', 'core'), { recursive: true });
    await fs.writeFile(path.join(repo, 'apps', 'core', 'package.json'), '{}');
    assert.equal(appRoot({}, path.join(repo, 'apps', 'core')), repo);
    assert.equal(appRoot({}, path.join(repo, 'apps')), path.join(repo, 'apps'), 'only apps/core itself maps to the root');
    assert.equal(appRoot({ VIPER_PRO_WORKSPACE_ROOT: path.join(repo, 'x') }, path.join(repo, 'apps', 'core')), path.join(repo, 'x'), 'explicit setting wins');
  } finally { await fs.rm(repo, { recursive: true, force: true }); }
});

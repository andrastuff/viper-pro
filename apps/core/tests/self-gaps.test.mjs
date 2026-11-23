import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { toolFailure } from '../src/server/tool-errors.ts';
import { classifyError } from '../src/server/error-taxonomy.ts';
import { dispatchOsTool } from '../src/tools/os/registry/index.ts';
import { repoAwareness } from '../src/server/repo-awareness.ts';

test('missing paths report PATH_NOT_FOUND with code, syscall and a workspace-relative path', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-gap-'));
  for (const [tool, args] of [['os_grep', { path: 'src', pattern: 'x' }], ['os_directory_list', { path: 'src' }], ['os_file_read', { path: 'src/a.ts' }]]) {
    let failure;
    try { await dispatchOsTool(tool, args, { workspaceRoot: root }); } catch (error) { failure = toolFailure(error, root); }
    assert.ok(failure, `${tool} should fail`);
    const { error } = failure.structuredContent;
    assert.equal(error.code, 'PATH_NOT_FOUND', tool);
    assert.match(error.detail, /^ENOENT \w+ src/, `${tool}: ${error.detail}`);
    assert.ok(!error.detail.includes(root), 'absolute workspace path is not echoed');
    assert.match(failure.content[0].text, /Detail: ENOENT/);
  }
});

test('permission and not-found classification does not swallow existing codes', () => {
  assert.equal(classifyError('ENOTDIR: not a directory').code, 'PATH_NOT_FOUND');
  assert.equal(classifyError('Path is outside the configured workspace').code, 'WORKSPACE_DENIED');
  assert.equal(classifyError('File changed; read again before writing').code, 'FILE_CONFLICT');
});

test('repoAwareness reports branch, recent commits by others, uncommitted changes, layout and claims', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-repo-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, env: { ...process.env, GIT_AUTHOR_NAME: 'Gemini', GIT_AUTHOR_EMAIL: 'g@x',
    GIT_COMMITTER_NAME: 'Gemini', GIT_COMMITTER_EMAIL: 'g@x' } });
  git('init', '-q', '-b', 'main');
  await fs.mkdir(path.join(root, 'apps', 'core'), { recursive: true });
  await fs.writeFile(path.join(root, 'apps', 'core', 'a.ts'), 'x');
  git('add', '.'); git('commit', '-q', '-m', 'chore(monorepo): move viper-pro into apps/core');
  await fs.writeFile(path.join(root, 'new.txt'), 'y');
  const claims = { list: async () => [{ agent: 'gemini', area: 'monorepo', files: ['apps/ui'], expiresAt: '2999-01-01T00:00:00Z' }] };
  const state = await repoAwareness(root, claims);
  assert.equal(state.branch, 'main');
  assert.equal(state.recentCommits[0].author, 'Gemini');
  assert.match(state.recentCommits[0].subject, /apps\/core/);
  assert.equal(state.uncommitted.count, 1);
  assert.deepEqual(state.topLevel, ['apps']);
  assert.equal(state.activeClaims[0].area, 'monorepo');
  assert.match(state.hint, /moved/);
});

test('repoAwareness never throws outside a git repository', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-nogit-'));
  const state = await repoAwareness(root);
  assert.ok('error' in state);
});

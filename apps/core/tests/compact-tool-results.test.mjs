import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import os from 'node:os'; import path from 'node:path';
import { listDirectoryCompact, grepFilesCompact } from '../src/tools/os/files/compact.ts';
import { listDirectory } from '../src/tools/os/files/list.ts';
import { grepFiles } from '../src/tools/os/files/grep.ts';

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'compact-'));
  await fs.mkdir(path.join(root, 'sub', 'deep'), { recursive: true });
  await fs.writeFile(path.join(root, 'a.ts'), 'export function one() {}\nconst x = 1;\n');
  await fs.writeFile(path.join(root, 'sub', 'b.ts'), 'export function two() {}\n');
  await fs.writeFile(path.join(root, 'sub', 'deep', 'c.ts'), 'nothing here\nexport function three() {}\n');
  return root;
}

test('compact directory listing keeps every file, relative to the root; directories with listed contents are implied', async () => {
  const root = await fixture();
  const full = await listDirectory({ path: root, recursive: true });
  const compact = await listDirectoryCompact({ path: root, recursive: true });
  assert.equal(compact.path, root);
  assert.equal(compact.totalCount, full.totalCount);
  assert.equal(compact.truncated, full.truncated);
  const rebuilt = compact.items.map(item => path.join(root, item.name.replace(/\/$/, '')));
  // sub/ and sub/deep/ are implied by the files below them; every file is still present.
  assert.deepEqual([...rebuilt].sort(), full.items.filter(item => !item.isDirectory).map(item => item.path).sort());
  assert.equal(compact.items.some(item => item.name.endsWith('/')), false);
  const empty = path.join(root, 'empty'); await fs.mkdir(empty);
  const withEmpty = await listDirectoryCompact({ path: root, recursive: true });
  assert.ok(withEmpty.items.some(item => item.name === 'empty/'), 'empty directory is still listed');
  const shallow = await listDirectoryCompact({ path: root, recursive: true, maxDepth: 1 });
  assert.ok(shallow.items.some(item => item.name === 'sub/'), 'directory at the depth limit is still listed');
  for (const item of compact.items) {
    const orig = full.items.find(entry => entry.path === path.join(root, item.name.replace(/\/$/, '')));
    assert.equal(item.name.endsWith('/'), orig.isDirectory);
    assert.equal('modified' in item, false, 'recursive listing omits dates');
    if (orig.isDirectory) assert.equal('sizeBytes' in item, false); else assert.equal(item.sizeBytes, orig.sizeBytes);
  }
  const flat = await listDirectoryCompact({ path: root });
  assert.ok(flat.items.every(item => /^\d{4}-\d\d-\d\d$/.test(item.modified)), 'flat listing keeps dates');
  assert.ok(JSON.stringify(compact).length < JSON.stringify(full).length * 0.6, 'at least 40% smaller');
});

test('single-folder chains do not use depth, so a shallow listing of a monorepo reaches its files', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'chain-'));
  await fs.mkdir(path.join(root, 'apps', 'core', 'src', 'channels'), { recursive: true });
  await fs.mkdir(path.join(root, 'apps', 'core', 'src', 'models'), { recursive: true });
  await fs.writeFile(path.join(root, 'apps', 'core', 'src', 'channels', 'x.ts'), '');
  await fs.writeFile(path.join(root, 'apps', 'core', 'src', 'models', 'y.ts'), '');
  const listed = await listDirectoryCompact({ path: root, recursive: true, maxDepth: 3 });
  assert.deepEqual(listed.items.map(item => item.name).sort(), ['apps/core/src/channels/x.ts', 'apps/core/src/models/y.ts']);
  assert.equal(listed.truncated, false);
  // A branching folder still uses a level: depth 1 stops at the first fork.
  const one = await listDirectoryCompact({ path: root, recursive: true, maxDepth: 1 });
  assert.deepEqual(one.items.map(item => item.name).sort(), ['apps/core/src/channels/', 'apps/core/src/models/']);
  assert.equal(one.truncated, true);
  // maxDepth without recursive means recursive; an explicit recursive: false stays flat.
  const implicit = await listDirectoryCompact({ path: root, maxDepth: 3 });
  assert.deepEqual(implicit.items.map(item => item.name).sort(), ['apps/core/src/channels/x.ts', 'apps/core/src/models/y.ts']);
  const flat = await listDirectoryCompact({ path: root, maxDepth: 3, recursive: false });
  assert.deepEqual(flat.items.map(item => item.name), ['apps/']);
  await fs.rm(root, { recursive: true, force: true });
});

test('compact grep keeps file, line and text for every match; one-file search names the file once', async () => {
  const root = await fixture();
  const full = await grepFiles({ path: root, pattern: 'export function' });
  const compact = await grepFilesCompact({ path: root, pattern: 'export function' });
  assert.equal(compact.root, root);
  assert.equal(compact.totalMatches, full.totalMatches);
  assert.equal(compact.truncated, full.truncated);
  assert.deepEqual(compact.matches.map(m => [path.join(root, m.file), m.line, m.text]), full.matches.map(m => [m.file, m.line, m.text]));
  const one = await grepFilesCompact({ path: path.join(root, 'a.ts'), pattern: 'export function' });
  assert.equal(one.file, path.join(root, 'a.ts'));
  assert.deepEqual(one.matches, [{ line: 1, text: 'export function one() {}' }]);
  const none = await grepFilesCompact({ path: root, pattern: 'zzz|yyy' });
  assert.equal(none.totalMatches, 0);
  assert.match(none.hint ?? '', /isRegex/);
});

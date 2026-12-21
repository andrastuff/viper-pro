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

test('compact directory listing keeps every entry, relative to the root, directories marked', async () => {
  const root = await fixture();
  const full = await listDirectory({ path: root, recursive: true });
  const compact = await listDirectoryCompact({ path: root, recursive: true });
  assert.equal(compact.path, root);
  assert.equal(compact.totalCount, full.totalCount);
  assert.equal(compact.truncated, full.truncated);
  const rebuilt = compact.items.map(item => path.join(root, item.name.replace(/\/$/, '')));
  assert.deepEqual([...rebuilt].sort(), full.items.map(item => item.path).sort());
  for (const item of compact.items) {
    const orig = full.items.find(entry => entry.path === path.join(root, item.name.replace(/\/$/, '')));
    assert.equal(item.name.endsWith('/'), orig.isDirectory);
    assert.equal(item.modified, orig.modifiedAt.slice(0, 10));
    if (orig.isDirectory) assert.equal('sizeBytes' in item, false); else assert.equal(item.sizeBytes, orig.sizeBytes);
  }
  assert.ok(JSON.stringify(compact).length < JSON.stringify(full).length * 0.6, 'at least 40% smaller');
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

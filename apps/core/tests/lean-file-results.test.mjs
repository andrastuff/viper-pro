import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import os from 'node:os'; import path from 'node:path';
import { formatted } from '../src/server/mcp-result-pipeline.ts';
import { readFileChunk } from '../src/tools/os/files/read.ts';
import { editFilePrecision } from '../src/tools/os/files/write.ts';
import { grepFiles } from '../src/tools/os/files/grep.ts';

async function folder(files, run) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lean-'));
  try { for (const [name, text] of Object.entries(files)) await fs.writeFile(path.join(dir, name), text); await run(dir); }
  finally { await fs.rm(dir, { recursive: true, force: true }); }
}

test('a read keeps content, hash and range, and drops what the caller already knows', () => folder({ 'a.txt': 'x\n  y\n' }, async dir => {
  const file = path.join(dir, 'a.txt');
  const { structuredContent: out } = await formatted('os_file_read', await readFileChunk({ path: file }), dir, { path: file });
  assert.equal(out.content, '1|x\n2|  y\n3|');
  assert.deepEqual(Object.keys(out).sort(), ['content', 'endLine', 'sha256', 'startLine', 'totalLines']);
}));

test('a cut read still says so and can be continued without losing a line', () => folder({ 'big.txt': Array.from({ length: 900 }, (_, i) => `line ${i} ${'z'.repeat(20)}`).join('\n') }, async dir => {
  const file = path.join(dir, 'big.txt'); const seen = [];
  for (let args = { path: file }, pages = 0; args && pages < 9; pages++) {
    const { structuredContent: out } = await formatted('os_file_read', await readFileChunk(args), dir, args);
    seen.push(...out.content.split('\n').map(row => Number(row.split('|')[0])));
    assert.equal(out.truncated === true, out.nextRead !== undefined);
    args = out.nextRead && { path: file, ...out.nextRead };
  }
  assert.deepEqual(seen, Array.from({ length: 900 }, (_, i) => i + 1));
}));

test('an edit reports summary, hash and numbered excerpts; a no-op edit stays visible', () => folder({ 'a.txt': 'one\ntwo\nthree\n' }, async dir => {
  const file = path.join(dir, 'a.txt');
  const run = async args => (await formatted('os_file_edit', await editFilePrecision({ path: file, ...args }), dir, args)).structuredContent;
  const out = await run({ target: 'two', replacement: 'TWO' });
  assert.match(out.snippets, /^1\|one\n2\|TWO\n3\|three/); assert.match(out.diffSummary, /1 replacement/); assert.match(out.sha256, /^[a-f0-9]{64}$/);
  for (const name of ['path', 'unchanged', 'replacementsCount']) assert.equal(name in out, false, name);
  assert.equal((await run({ target: 'TWO', replacement: 'TWO' })).unchanged, true);
}));

test('filePattern supports {a,b} groups, and a pattern that matches no file is not reported as "no match"', () => folder({ 'a.ts': 'hit', 'b.tsx': 'hit', 'c.js': 'hit', 'x{1}.md': 'hit' }, async dir => {
  const names = async filePattern => (await grepFiles({ path: dir, pattern: 'hit', filePattern })).matches.map(match => path.basename(match.file)).sort();
  assert.deepEqual(await names('*.{ts,tsx}'), ['a.ts', 'b.tsx']);
  assert.deepEqual(await names('{a,c}.{ts,js}'), ['a.ts', 'c.js']);
  assert.deepEqual(await names('x{1}.md'), ['x{1}.md']);
  assert.match((await grepFiles({ path: dir, pattern: 'hit', filePattern: '*.py' })).hint, /nothing was searched/);
  assert.equal((await grepFiles({ path: dir, pattern: 'absent', filePattern: '*.ts' })).hint, undefined);
  await assert.rejects(grepFiles({ path: dir, pattern: 'hit', filePattern: '{a,b,c,d}{a,b,c,d}{a,b,c,d}{a,b}' }), /Invalid file pattern/);
}));

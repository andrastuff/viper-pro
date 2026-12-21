import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import os from 'node:os'; import path from 'node:path';
import { grepFiles, normalizeRegexFlags } from '../src/tools/os/files/grep.ts';

test('leading (?i) in regex mode means case-insensitive instead of failing', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'grepflag-'));
  await fs.writeFile(path.join(root, 'a.txt'), 'DASHSCOPE_API_KEY=1\nother\n');
  const res = await grepFiles({ path: root, pattern: '(?i)dashscope', isRegex: true });
  assert.equal(res.totalMatches, 1);
  assert.equal(res.matches[0].line, 1);
});

test('inline flag handling is narrow: literal mode, bare (?i), and invalid regexes are unchanged', async () => {
  const lit = { path: '.', pattern: '(?i)x' };
  assert.equal(normalizeRegexFlags(lit), lit);
  const bare = { path: '.', pattern: '(?i)', isRegex: true };
  assert.equal(normalizeRegexFlags(bare), bare);
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'grepflag-'));
  await fs.writeFile(path.join(root, 'a.txt'), 'abc\n');
  await assert.rejects(grepFiles({ path: root, pattern: '(unclosed', isRegex: true }));
});

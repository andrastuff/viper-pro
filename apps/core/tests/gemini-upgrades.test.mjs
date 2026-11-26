import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs/promises'; import path from 'node:path'; import os from 'node:os';
import { resolveModelContextBudget, resolveModelContextWindow } from '../src/models/context-window.ts';
import { codeOutline } from '../src/tools/os/files/outline.ts';
import { rank, stem } from '../src/memory/search.ts';
import { extractPageContent } from '../src/browser/extract.ts';

test('context window per model: catalog, family heuristics and a conservative default; budget scales with it', () => {
  assert.equal(resolveModelContextWindow('qwen', 'qwen3.8-flash'), 131072);
  assert.equal(resolveModelContextWindow('qwen', 'qwen-image-3.0'), 65536);
  assert.equal(resolveModelContextWindow('anthropic', 'claude-sonnet-9'), 200000, 'family heuristic for unlisted models');
  assert.equal(resolveModelContextWindow('', 'something-unknown'), 65536, 'unknown models get the conservative default');
  const small = resolveModelContextBudget('qwen', 'qwen3.8-flash'), large = resolveModelContextBudget('gemini', 'gemini-4-hydrogen');
  assert.ok(small.windowTokens < large.windowTokens && small.maxInputBytes <= large.maxInputBytes);
});

test('code outline: Python decorators belong to their def, nested defs are functions, strings are not code; Markdown ignores fences', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'viper-outline-'));
  try {
    const py = path.join(dir, 'a.py'), md = path.join(dir, 'b.md');
    await fs.writeFile(py, '@decorator\ndef top(a):\n    """doc\n    def fake(): pass\n    """\n    return a\n\nclass Box:\n    def method(self):\n        def inner():\n            pass\n        return 1\n');
    await fs.writeFile(md, '# Title\n## Install\n```sh\n# not a heading\n```\n## Usage\ntext\n');
    const rows = (await codeOutline({ path: py })).symbols.map(s => [s.name, s.kind, s.startLine]);
    assert.deepEqual(rows, [['top', 'FunctionDeclaration', 1], ['Box', 'ClassDeclaration', 8], ['method', 'MethodDeclaration', 9], ['inner', 'FunctionDeclaration', 10]]);
    const heads = (await codeOutline({ path: md })).symbols.map(s => [s.name, s.startLine, s.endLine]);
    assert.deepEqual(heads, [['Title', 1, 7], ['Install', 2, 5], ['Usage', 6, 7]]);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('memory ranking: Indonesian meN-/peN- forms meet at one root, title beats body', () => {
  assert.deepEqual(['memasang', 'pemasangan', 'pasang', 'menulis', 'tulis', 'pengirim', 'kirim', 'pentingnya', 'penting'].map(stem),
    ['pasang', 'pasang', 'pasang', 'tuli', 'tuli', 'kirim', 'kirim', 'pent', 'pent']);
  const doc = (id, title, body) => ({ id, project: 'p', kind: 'note', title, body, tags: [], updatedAt: '2026-11-01' });
  const docs = [doc('a', 'Deploy ke server', 'langkah umum'), doc('b', 'Catatan', 'cara deploy ke server'), doc('c', 'Instalasi', 'cara memasang dependensi')];
  assert.deepEqual(rank(docs, 'deploy', 3).map(h => h.id), ['a', 'b']);
  assert.deepEqual(rank(docs, 'pemasangan', 3).map(h => h.id), ['c']);
});

test('query-focused extraction: a page that fits is returned whole; a long page keeps the relevant part and marks every skip', () => {
  const small = extractPageContent('<html><body><article><h1>A</h1><p>alpha</p><h2>B</h2><p>beta install</p></article></body></html>', 'https://x.test/', { query: 'install', maxChars: 3000 });
  assert.match(small.text, /alpha/); assert.doesNotMatch(small.text, /skipped/);
  const block = (h, w) => `<h2>${h}</h2>` + Array.from({ length: 60 }, () => `<p>${w} lorem ipsum dolor sit amet.</p>`).join('');
  const html = `<html><body><article><h1>Doc</h1><p>intro</p>${block('Pricing', 'price plan')}${block('Setup', 'install npm setup')}${block('FAQ', 'question answer')}</article></body></html>`;
  const focused = extractPageContent(html, 'https://x.test/', { query: 'install setup', maxChars: 3000 });
  assert.match(focused.text, /install npm setup/); assert.doesNotMatch(focused.text, /price plan/);
  assert.match(focused.text, /^\[\.\.\. skipped/); assert.match(focused.text, /skipped unrelated sections \.\.\.\]$/);
  assert.equal(focused.truncated, true);
});

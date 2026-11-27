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
  const small = resolveModelContextBudget('qwen', 'qwen3.8-flash', { VIPER_CONTEXT_TARGET_TOKENS: 'off' }), large = resolveModelContextBudget('gemini', 'gemini-4-hydrogen', { VIPER_CONTEXT_TARGET_TOKENS: 'off' });
  assert.ok(small.windowTokens < large.windowTokens && small.maxInputBytes <= large.maxInputBytes);
});

test('VIPER_CONTEXT_TARGET_TOKENS defaults to 65536, can be overridden or turned off, and never raises above model window', () => {
  const defaulted = resolveModelContextBudget('gemini', 'gemini-4-hydrogen', {});
  assert.equal(defaulted.windowTokens, 65_536, 'unset = default target 65536');
  const real = resolveModelContextBudget('gemini', 'gemini-4-hydrogen', { VIPER_CONTEXT_TARGET_TOKENS: 'off' });
  assert.equal(real.windowTokens, 1_000_000, 'off = real window');
  const capped = resolveModelContextBudget('gemini', 'gemini-4-hydrogen', { VIPER_CONTEXT_TARGET_TOKENS: '100000' });
  assert.equal(capped.windowTokens, 100_000);
  assert.ok(capped.framingReserveTokens < capped.windowTokens);
  assert.equal(resolveModelContextBudget('qwen', 'qwen3.8-flash', { VIPER_CONTEXT_TARGET_TOKENS: '900000' }).windowTokens, 131072, 'never above the model window');
  for (const bad of ['abc', '1000', '-5', '', '1.5e5x']) {
    assert.equal(resolveModelContextBudget('gemini', 'gemini-4-hydrogen', { VIPER_CONTEXT_TARGET_TOKENS: bad }).windowTokens, 65_536, `ignored -> default: ${bad}`);
  }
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

test('project check parsers: pytest -q summary line (no ====) is read; JSON reports parse', async () => {
  const { parsePytest, parseVitest, parseEslint } = await import('../src/tools/os/project-check-parsers.ts');
  const py = parsePytest('..F.\nFAILED tests/test_a.py::test_x - AssertionError: 1 != 2\n1 failed, 3 passed, 1 skipped in 0.12s\n');
  assert.deepEqual(py.summary, { failed: 1, passed: 3, skipped: 1 });
  assert.equal(py.failures[0].name, 'tests/test_a.py::test_x');
  const vi = parseVitest(JSON.stringify({ numTotalTests: 2, numPassedTests: 1, numFailedTests: 1,
    testResults: [{ name: 'a.test.ts', assertionResults: [{ fullName: 'adds', status: 'failed', failureMessages: ['expected 3'] }, { status: 'passed' }] }] }));
  assert.deepEqual([vi.summary, vi.failures.map(f => f.name)], [{ tests: 2, pass: 1, fail: 1 }, ['adds']]);
  const es = parseEslint(JSON.stringify([{ filePath: String.raw`C:\p\a.ts`, messages: [{ line: 3, column: 1, severity: 2, ruleId: 'complexity', message: 'too complex' }] }, { filePath: 'b.ts', messages: [] }]));
  assert.deepEqual(es, [{ file: 'C:/p/a.ts', line: 3, column: 1, code: 'complexity', message: 'too complex' }]);
});

test('skill search: exact and Indonesian queries find the right skill; runtimes and weak tails do not add noise', async () => {
  const { searchSkills } = await import('../src/skills/search.ts');
  const skill = (name, description, tags = []) => ({ name, description, tags, runtimes: ['python'], revision: 'r', scriptCount: 1, parameters: {} });
  const skills = [skill('python-data-plotter', 'Generate Plotly or Matplotlib charts from CSV/JSON data.', ['chart']),
    skill('pdf-report', 'Create PDF reports from markdown.'), skill('db-backup', 'Backup PostgreSQL database with pg_dump.'),
    skill('video-slideshow', 'Make a slideshow video from images.')];
  const names = (query) => searchSkills(skills, query, 5).items.map(item => item.name);
  assert.deepEqual(names('python-data-plotter'), ['python-data-plotter']);
  assert.deepEqual(names('buat grafik dari csv'), ['python-data-plotter']);
  assert.equal(names('cadangan basis data')[0], 'db-backup');
  assert.deepEqual(names('laporan pdf'), ['pdf-report']);
  assert.deepEqual(names('xyz-unknown'), []);
  assert.equal(searchSkills(skills, '', 2).total, 4, 'an empty query lists everything');
});

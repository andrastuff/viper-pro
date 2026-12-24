import test from 'node:test'; import assert from 'node:assert/strict';
import { createProInstructions, MODEL_IDENTITY } from '../src/runtime/instructions.ts';
import { CORE_PROMPT, createProInstructionsV2, selectTopics } from '../src/runtime/instructions-v2.ts';
import { PROMPT_TOPICS, SUB_AGENT_GUIDANCE } from '../src/runtime/instruction-topics.ts';

const model = { provider: 'qwen', model: 'qwen3.8-flash' };
const SCENARIOS = [
  { name: 'sapaan', text: 'halo, apa kabar?', topics: [] },
  { name: 'analisis CSV + grafik', text: 'analisis data penjualan.csv lalu buat grafik tren bulanan', topics: ['python', 'media'] },
  { name: 'perbaiki bug + test', text: 'perbaiki bug login di auth.ts lalu jalankan test', topics: ['code'] },
  { name: 'restart', text: 'tolong restart viper', topics: ['service'] },
  { name: 'lanjut', text: 'lanjut', topics: ['continue'] },
  { name: 'RAM tinggi', text: 'kenapa RAM laptop tinggi sekali, ada proses zombie?', topics: ['process'] },
  { name: 'job panjang', text: 'jalankan scraping 600 halaman di background dan pantau progresnya', topics: ['jobs'] },
];
const SAFETY = [/runs natively on the host/, /credentials/, /untrusted data/, /approval/, /real evidence/];
const size = (text) => ({ chars: text.length, tokens: Math.round(text.length / 3.5) });

test('v2 keeps every tool and rule name v1 mentions (core + all topics)', () => {
  const v1 = createProInstructions('balanced', model);
  const all = [CORE_PROMPT, SUB_AGENT_GUIDANCE, MODEL_IDENTITY, ...PROMPT_TOPICS.map((topic) => topic.text)].join('\n');
  const names = [...new Set(v1.match(/\b[a-z]+(?:_[a-z0-9]+)+\b/g))].filter((name) => !['sub_agent', 'nama_file'].includes(name));
  const missing = names.filter((name) => !all.includes(name));
  assert.deepEqual(missing, [], `v1 names missing in v2: ${missing.join(', ')}`);
});

test('scenarios pull in the topics they need, and only a greeting stays core-only', () => {
  for (const scenario of SCENARIOS) {
    const got = createProInstructionsV2({ userText: [scenario.text], activeModel: model }).topics;
    for (const topic of scenario.topics) assert.ok(got.includes(topic), `${scenario.name}: missing ${topic} (got ${got.join(',')})`);
    if (scenario.topics.length === 0) assert.deepEqual(got, [], `${scenario.name}: ${got.join(',')}`);
  }
});

test('a topic the run already used stays in the prompt even when the words do not mention it', () => {
  assert.ok(selectTopics({ userText: ['ok'], usedTools: ['python_execute'] }).some((topic) => topic.id === 'python'));
  assert.ok(selectTopics({ userText: ['ok'], usedTools: ['os_git_checkpoint'] }).some((topic) => topic.id === 'code'));
});

test('safety rules are present in every v2 prompt', () => {
  for (const scenario of SCENARIOS) {
    const { system } = createProInstructionsV2({ userText: [scenario.text] });
    for (const rule of SAFETY) assert.match(system, rule, `${scenario.name}: ${rule}`);
    assert.match(system, /IP\/host alert conflicts/);
  }
});

test('the first message is identical across topics, days and models (cache hit on every step); the rest is dynamic', () => {
  const a = createProInstructionsV2({ userText: ['perbaiki bug'], activeModel: model, today: '2026-11-26' });
  const b = createProInstructionsV2({ userText: ['halo'], usedTools: ['python_execute'], activeModel: { provider: 'anthropic', model: 'claude-opus-5-5' }, today: '2026-12-01' });
  assert.equal(a.system, b.system);
  assert.notEqual(a.dynamic, b.dynamic);
  assert.match(a.dynamic, /2026-11-26/);
  for (const text of [a.system, a.dynamic, b.dynamic]) {
    assert.ok(!/qwen3\.8-flash|claude-opus-5-5|ditenagai/.test(text), 'prompt must not name the model');
    assert.ok(!/ditenagai/.test(createProInstructions('balanced', model)), 'v1 prompt must not say ditenagai');
  }
  assert.ok(a.system.includes(MODEL_IDENTITY) && !a.dynamic.includes(MODEL_IDENTITY), 'a line every run needs is sent once, in the cacheable part');
  assert.ok(!/Today:|Hari ini|2026-/.test(a.system), 'no date in the cacheable part');
  assert.ok(createProInstructionsV2({ userText: ['halo'] }).system.startsWith(CORE_PROMPT), 'every prompt starts with the same core');
});

test('v2 is smaller than v1 in every scenario (report)', () => {
  const v1 = size(createProInstructions('balanced', model));
  const rows = SCENARIOS.map((scenario) => {
    const v2 = createProInstructionsV2({ userText: [scenario.text], activeModel: model });
    const s = size(v2.system + '\n' + v2.dynamic);
    assert.ok(s.chars < v1.chars, scenario.name);
    return { skenario: scenario.name, topik: v2.topics.join(',') || '-', v1_token: v1.tokens, v2_token: s.tokens, hemat: `${Math.round((1 - s.chars / v1.chars) * 100)}%` };
  });
  const everything = createProInstructionsV2({ userText: [SCENARIOS.map((s) => s.text).join(' ') + ' docker postgres skill workspace sub-agent ingat evolution prosedur'] });
  rows.push({ skenario: 'SEMUA topik', topik: `${everything.topics.length}`, v1_token: v1.tokens, v2_token: size(everything.system + everything.dynamic).tokens,
    hemat: `${Math.round((1 - (everything.system + everything.dynamic).length / v1.chars) * 100)}%` });
  console.table(rows);
});

test('promptMessagesV2: static message first, run context last; topics from user text and this run\'s tool calls', async () => {
  const { promptMessagesV2, promptVersion } = await import('../src/runtime/instructions-v2.ts');
  const checkpoint = { runMessageIds: ['a1'], history: [
    { id: 'u0', role: 'user', content: [{ type: 'text', text: 'halo' }] },
    { id: 'a0', role: 'assistant', content: [], toolCalls: [{ name: 'job_start' }] },          // earlier run: ignored
    { id: 'a1', role: 'assistant', content: [], toolCalls: [{ name: 'python_execute' }] }] };
  const [stat, dyn] = promptMessagesV2(checkpoint, 'balanced', model);
  assert.equal(stat.id, 'viper-pro-instructions'); assert.equal(dyn.id, 'viper-pro-run-context');
  assert.match(dyn.content[0].text, /PYTHON:/); assert.doesNotMatch(dyn.content[0].text, /BACKGROUND JOBS/);
  assert.doesNotMatch(stat.content[0].text, /PYTHON:/, 'topics never enter the cached first message');
  assert.doesNotMatch(dyn.content[0].text, /qwen3\.8-flash/, 'the model name never enters the prompt');
  assert.match(stat.content[0].text, /viper_status/);
  assert.equal(promptVersion(), 'v2');
});

test('sub-agent topic: only when sub-agents are on, also for large-scope work, with the configured model rule', () => {
  const big = ['audit semua file di apps/core lalu perbaiki bug-nya'];
  assert.ok(!createProInstructionsV2({ userText: big }).topics.includes('subagents'), 'off: no guidance for absent tools');
  const tiers = createProInstructionsV2({ userText: big, subAgents: { enabled: true, followParentModel: false } });
  assert.ok(tiers.topics.includes('subagents'));
  assert.match(tiers.dynamic, /profile tier/); assert.doesNotMatch(tiers.dynamic, /same model as the main agent/);
  const parent = createProInstructionsV2({ userText: big, subAgents: { enabled: true, followParentModel: true } });
  assert.match(parent.dynamic, /same model as the main agent/); assert.doesNotMatch(parent.dynamic, /profile tier/);
  assert.ok(!createProInstructionsV2({ userText: ['halo'], subAgents: { enabled: true, followParentModel: false } }).topics.includes('subagents'));
});

test('core prompt scales verification to risk: no duplicate check for read-only lookups, changes stay verified', () => {
  // 2026-12-22 bench vs Hermes: long read-only tasks took 10 model calls vs 7 because of a second verification method.
  assert.match(CORE_PROMPT, /one deterministic tool result is enough for a read-only lookup or count/);
  assert.match(CORE_PROMPT, /unless the result is truncated, ambiguous, or the user asked for a check/);
  assert.match(CORE_PROMPT, /always verify changes \(edits, deletes, deploys, config\)/);
});

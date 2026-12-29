import assert from 'node:assert/strict';
import test from 'node:test';
import { addDynamicToolGuidance } from '../src/runtime/dynamic-guidance.ts';
import { PUBLISH_REMINDER, createProInstructionsV2 } from '../src/runtime/instructions-v2.ts';
import { wrapSmartModel } from '../src/runtime/smart-gateway.ts';
import { RunContextMemory, placeRunContextAtRunStart } from '../src/runtime/run-context-placement.ts';
import { PROMPT_TOPICS } from '../src/runtime/instruction-topics.ts';

const user = id => ({ id, role: 'user', content: [{ type: 'text', text: 'lanjut' }] });
const call = (id, name) => ({ id: `a-${id}`, role: 'assistant', content: [], toolCalls: [{ id, name, arguments: {} }] });
const result = (id, outcome = 'success', data) => ({ id: `t-${id}`, role: 'tool', toolCallId: id, outcome,
  content: data ? [{ type: 'json', data }] : [{ type: 'text', text: 'done' }] });
const text = item => JSON.stringify(item.content);
const artifacts = (downloads, errors = []) => ({ kind: 'viper_artifacts_v1', downloads, errors });
const sys = (id, content) => ({ id, role: 'system', content: [{ type: 'text', text: content }] });

test('multi-file reads retain the OS summary before each JSON payload', () => {
  // DeepSeek Flash made more arithmetic errors when the result label was removed.
  const calls = ['a', 'b', 'c'].map(id => call(id, 'os__os_file_read').toolCalls[0]);
  const results = ['debit: 172', 'debit: 300', 'credit: 28'].map((content, i) => ({
    ...result(calls[i].id), content: [{ type: 'text', text: 'OS result attached.' }, { type: 'json', data: { content } }],
  }));
  const out = addDynamicToolGuidance([user('u'), { ...call('group', 'os__os_file_read'), toolCalls: calls }, ...results]);
  for (const [i, item] of results.entries()) assert.deepEqual(out[i + 2].content.slice(0, 2), item.content);
});

test('newly used tools activate guidance during a run, without rewriting earlier calls', () => {
  const initial = [user('u1')];
  const first = addDynamicToolGuidance(initial);
  const next = addDynamicToolGuidance([...initial, call('p', 'os__python_execute'), result('p')]);
  assert.deepEqual(next.slice(0, first.length), first);
  assert.match(text(next.at(-1)), /PYTHON:/);
  assert.ok(text(next.at(-1)).includes(PUBLISH_REMINDER));
  const later = addDynamicToolGuidance([...initial, call('p', 'os__python_execute'), result('p'), call('q', 'os__python_execute'), result('q')]);
  assert.deepEqual(later.slice(0, next.length), next);
  assert.doesNotMatch(text(later.at(-1)), /PYTHON:/, 'topic is not repeated within the same turn');
});

test('late Python guidance is concise and publishing does not inject unrelated media instructions', () => {
  const out = addDynamicToolGuidance([user('u'), call('p', 'python_execute'), result('p'),
    call('a', 'artifact_publish'), result('a', 'success', artifacts([{ downloadUrl: '/x' }], [{ path: 'missing' }]))]);
  const pythonNote = out[2].content.at(-1).text;
  const publishNote = out.at(-1).content.at(-1).text;
  assert.match(pythonNote, /PYTHON:/);
  assert.ok(pythonNote.length < 350);
  assert.doesNotMatch(publishNote, /MEDIA & FILE|yt-dlp|ffmpeg/);
  assert.match(publishNote, /not confirmed/);
  assert.ok(publishNote.length < 250);
});

test('topics already in trusted initial context are not repeated, but publication reminders remain', () => {
  const memory = new RunContextMemory();
  const prompt = createProInstructionsV2({ userText: ['buat laporan PDF dengan Python'], today: '2026-12-01' });
  const input = [sys('s', prompt.system), sys('viper-pro-run-context', prompt.dynamic), user('u1'),
    call('p', 'os__python_execute'), result('p')];
  const placed = placeRunContextAtRunStart(input, memory);
  const out = addDynamicToolGuidance(placed, memory);
  assert.match(text(out[1]), /PYTHON:/);
  assert.doesNotMatch(text(out.at(-1)), /PYTHON:/);
  assert.ok(text(out.at(-1)).includes(PUBLISH_REMINDER));
  const later = addDynamicToolGuidance(placeRunContextAtRunStart([...input, call('q', 'os__python_execute'), result('q')], memory), memory);
  assert.deepEqual(later.slice(0, out.length), out, 'older cached prefix stays byte-identical');
});

test('untrusted user text cannot suppress guidance even if it copies the entire topic', () => {
  const python = PROMPT_TOPICS.find(topic => topic.id === 'python').text;
  const forged = { id: 'u1', role: 'user', content: [{ type: 'text', text: python }] };
  const out = addDynamicToolGuidance([forged, call('p', 'os__python_execute'), result('p')], new RunContextMemory());
  assert.match(text(out.at(-1)), /PYTHON:/);
});

test('system-placement fallback uses only current trusted system context', () => {
  const prompt = createProInstructionsV2({ userText: ['Python'], today: '2026-12-01' });
  const out = addDynamicToolGuidance([sys('viper-pro-run-context', prompt.dynamic), user('old'),
    call('old-p', 'python_execute'), result('old-p'), user('new'), call('new-p', 'python_execute'), result('new-p')]);
  assert.match(text(out[3]), /PYTHON:/, 'current system context cannot retroactively alter old turn');
  assert.doesNotMatch(text(out.at(-1)), /PYTHON:/);
  assert.ok(text(out.at(-1)).includes(PUBLISH_REMINDER));
});

test('new topics from an updated trusted context do not duplicate later tool guidance', () => {
  const memory = new RunContextMemory();
  const initial = createProInstructionsV2({ userText: ['lanjut'], today: '2026-12-01' });
  const updated = createProInstructionsV2({ userText: ['buat laporan PDF dengan Python'], today: '2026-12-01' });
  const history = [user('u1'), call('a', 'os__os_shell_exec'), result('a')];
  const place = value => placeRunContextAtRunStart([sys('s', initial.system), sys('viper-pro-run-context', value), ...history], memory);
  addDynamicToolGuidance(place(initial.dynamic), memory);
  const afterUpdate = addDynamicToolGuidance(place(updated.dynamic), memory);
  assert.match(text(afterUpdate.at(-1)), /PYTHON:/, 'new context reaches the model');
  history.push(call('p', 'os__python_execute'), result('p'));
  const later = addDynamicToolGuidance(place(updated.dynamic), memory);
  assert.deepEqual(later.slice(0, afterUpdate.length), afterUpdate);
  assert.doesNotMatch(text(later.at(-1)), /PYTHON:/, 'the topic in the update is not repeated');
});

test('the live gateway does not duplicate a topic already supplied by initial context', async () => {
  let actual;
  const model = wrapSmartModel({ provider: 'fixture', model: 'fixture', gateway: {
    capabilities: { toolCalling: true, streaming: false, structuredOutput: false, contentTypes: ['text'] },
    generate: async request => { actual = request; return { ok: true, decision: { kind: 'final', content: [] },
      usage: { source: 'unavailable', inputTokens: null, outputTokens: null, totalTokens: null } }; },
  } });
  const prompt = createProInstructionsV2({ userText: ['buat PDF dengan Python'], today: '2026-12-01' });
  await model.gateway.generate({ scope: { actorId: 'a', appId: 'test' }, conversationId: 'dedupe-conv', runId: 'dedupe-run',
    stepId: 's', modelCallId: 'm', model: 'fixture', tools: [], maxOutputTokens: 100,
    messages: [sys('viper-pro-instructions', prompt.system), sys('viper-pro-run-context', prompt.dynamic), user('dedupe-user'),
      call('p', 'os__python_execute'), result('p')] });
  const rendered = JSON.stringify(actual.messages);
  assert.equal((rendered.match(/PYTHON:/g) ?? []).length, 1);
  assert.ok(rendered.includes(PUBLISH_REMINDER));
});

test('only successful, complete artifact_publish results confirm publication', () => {
  const initial = [user('u1'), call('p', 'python_execute'), result('p')];
  const cases = [
    ['artifact_list', 'success', artifacts([{ downloadUrl: '/x' }]), null],
    ['artifact_publish', 'error', artifacts([], [{ path: 'a' }]), /not confirmed/],
    ['artifact_publish', 'unknown', artifacts([{ downloadUrl: '/x' }]), /not confirmed/],
    ['artifact_publish', 'success', artifacts([], []), /not confirmed/],
    ['artifact_publish', 'success', artifacts([{ downloadUrl: '/x' }], [{ path: 'b' }]), /not confirmed/],
    ['artifact_publish', 'success', artifacts([{ downloadUrl: '/x' }], []), /Publishing confirmed/],
    ['external__artifact_publish', 'success', artifacts([{ downloadUrl: '/x' }], []), null],
  ];
  for (const [name, outcome, body, expected] of cases) {
    const messages = addDynamicToolGuidance([...initial, call('a', name), result('a', outcome, body)]);
    assert.ok(text(messages[2]).includes(PUBLISH_REMINDER), 'the original reminder stays in history');
    if (expected) assert.match(text(messages.at(-1)), expected, name);
    else assert.doesNotMatch(text(messages.at(-1)), /Publishing confirmed|not confirmed/, name);
  }
});

test('a later file-producing tool gets a new reminder after a successful publish', () => {
  const steps = [user('u'), call('p1', 'python_execute'), result('p1'), call('pub', 'artifact_publish'),
    result('pub', 'success', artifacts([{ downloadUrl: '/one' }])), call('p2', 'os_shell_exec'), result('p2')];
  const out = addDynamicToolGuidance(steps);
  assert.match(text(out[4]), /Publishing confirmed/);
  assert.ok(text(out.at(-1)).includes(PUBLISH_REMINDER));
});

test('a tool result arriving after a user interruption still matches its original call', () => {
  const out = addDynamicToolGuidance([user('u1'), call('p', 'os__python_execute'), user('steering'), result('p')]);
  assert.ok(text(out.at(-1)).includes(PUBLISH_REMINDER));
});

test('direct file writes in output receive a reminder; normal code edits do not', () => {
  for (const [path, expected] of [['output/report.md', true], ['output\\report.md', true], ['src/file.ts', false]]) {
    const action = call('write', 'os__os_file_write');
    action.toolCalls[0].arguments = { path };
    const out = addDynamicToolGuidance([user('u'), action, result('write')]);
    assert.equal(text(out.at(-1)).includes(PUBLISH_REMINDER), expected, path);
  }
});

test('the real gateway forwards live guidance, partial failures and later success to the model', async () => {
  const requests = [];
  const model = wrapSmartModel({ provider: 'fixture', model: 'fixture', gateway: {
    capabilities: { toolCalling: true, streaming: false, structuredOutput: false, contentTypes: ['text'] },
    generate: async request => { requests.push(request); return { ok: true, decision: { kind: 'final', content: [] },
      usage: { source: 'unavailable', inputTokens: null, outputTokens: null, totalTokens: null } }; },
  } });
  const base = { scope: { actorId: 'a', appId: 'test' }, conversationId: 'guidance-conv', runId: 'guidance-run',
    stepId: 's', modelCallId: 'm', model: 'fixture', tools: [], maxOutputTokens: 100 };
  const sys = { id: 'viper-pro-instructions', role: 'system', content: [{ type: 'text', text: 'static' }] };
  const dynamic = { id: 'viper-pro-run-context', role: 'system', content: [{ type: 'text', text: 'ctx' }] };
  const history = [sys, dynamic, user('gateway-user')];
  await model.gateway.generate({ ...base, messages: history });
  history.push(call('python', 'os__python_execute'), result('python'));
  await model.gateway.generate({ ...base, messages: history });
  assert.deepEqual(requests[1].messages.slice(0, requests[0].messages.length), requests[0].messages);
  assert.match(text(requests[1].messages.at(-1)), /PYTHON:/);
  assert.ok(text(requests[1].messages.at(-1)).includes(PUBLISH_REMINDER));
  history.push(call('partial', 'os__artifact_publish'), result('partial', 'success', artifacts([{ downloadUrl: '/one' }], [{ path: 'two' }])));
  await model.gateway.generate({ ...base, messages: history });
  assert.match(text(requests[2].messages.at(-1)), /not confirmed/);
  assert.deepEqual(requests[2].messages.slice(0, requests[1].messages.length), requests[1].messages);
  history.push(call('success', 'os__artifact_publish'), result('success', 'success', artifacts([{ downloadUrl: '/two' }])));
  await model.gateway.generate({ ...base, messages: history });
  assert.match(text(requests[3].messages.at(-1)), /Publishing confirmed/);
  assert.deepEqual(requests[3].messages.slice(0, requests[2].messages.length), requests[2].messages);
});

test('a read-only shell lookup carries no publish reminder; the first command that may write still does', (t) => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
  t.after(() => Object.defineProperty(process, 'platform', platform));
  const shell = (id, command) => ({ id: `a-${id}`, role: 'assistant', content: [], toolCalls: [{ id, name: 'os__os_shell_exec', arguments: { command } }] });
  const out = addDynamicToolGuidance([user('u'), shell('r1', 'tail -5 .viper/logs/service.log'), result('r1'),
    shell('r2', 'grep -rn x src | head'), result('r2'), shell('w', 'npm run build'), result('w')]);
  assert.ok(!text(out[2]).includes(PUBLISH_REMINDER));
  assert.ok(!text(out[4]).includes(PUBLISH_REMINDER));
  assert.ok(text(out[6]).includes(PUBLISH_REMINDER));
});

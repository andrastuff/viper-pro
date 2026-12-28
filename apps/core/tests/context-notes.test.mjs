import test from 'node:test';
import assert from 'node:assert/strict';
import { ContextNotes, contextNotesEnabled, createDialogLoader, staysOnModel, withNoteEffort } from '../src/runtime/context-notes.ts';
import { projectHistorySummary } from '../src/runtime/history-summary.ts';
import { wrapSmartModel } from '../src/runtime/smart-gateway.ts';

const scope = { actorId: 'actor-a', appId: 'app-a' };
const usage = { source: 'provider', inputTokens: 10, outputTokens: 1, totalTokens: 11 };
const final = text => ({ ok: true, decision: { kind: 'final', content: [{ type: 'text', text }] }, usage });
const long = 'Alasan panjang. '.repeat(400);
const dialog = [{ id: 'message-1', role: 'user', text: 'Sandbox biarkan saja' }, { id: 'message-2', role: 'assistant', text: long }];
const summary = id => ({ id, role: 'user', content: [{ type: 'text', text: '[History summary] ringkas' }] });
const kept = { id: 'message-9', role: 'user', content: [{ type: 'text', text: 'lanjut' }] };

function request(runId = 'run-1', summaryId = 'context-a') {
  return { scope, conversationId: 'conversation-a', runId, stepId: 'step-1', modelCallId: `model_call-${runId}`, model: 'selected-model',
    messages: [summary(summaryId), kept], tools: [], maxOutputTokens: 100 };
}
function gateway(reply = final('DECISIONS\n- Sandbox dibiarkan [message-1]')) {
  const calls = [];
  return { calls, capabilities: {}, generate: async (req, options) => { calls.push({ req, options }); return typeof reply === 'function' ? reply() : reply; } };
}
const textOf = message => message.content.map(block => block.text).join('\n');

test('a note is written by the model of the run itself, without tools, and shown from the next run on', async () => {
  const notes = new ContextNotes(async () => dialog), model = gateway();
  const before = request().messages;
  assert.equal(notes.apply(request(), before), before, 'no note yet: untouched');
  await notes.refresh(request(), 'qwen', model);
  assert.equal(model.calls.length, 1);
  assert.equal(model.calls[0].req.model, 'selected-model');
  assert.deepEqual(model.calls[0].req.tools, []);
  assert.match(String(model.calls[0].req.runId), /^run-context-note-/);
  assert.doesNotMatch(textOf(notes.apply(request('run-1'), request('run-1').messages)[0]), /Sandbox dibiarkan/, 'same run keeps its cached prefix');
  const next = notes.apply(request('run-2'), request('run-2').messages);
  assert.match(textOf(next[0]), /hints that can be wrong[\s\S]*Sandbox dibiarkan/);
  assert.equal(next[1], kept);
});

test('a failed or throwing call keeps the code-only summary, calls no other model and waits before retrying', async () => {
  for (const reply of [{ ok: false, error: { code: 'rate_limited', message: 'quota', retryable: true }, usage }, () => { throw new Error('socket'); }]) {
    let now = 1_000;
    const notes = new ContextNotes(async () => dialog, () => now), model = gateway(reply);
    await notes.refresh(request(), 'qwen', model);
    await notes.refresh(request('run-2'), 'qwen', model);
    assert.equal(model.calls.length, 1, 'cooldown');
    assert.equal(model.calls[0].req.model, 'selected-model');
    assert.equal(notes.apply(request('run-3'), request('run-3').messages)[0].content.length, 1);
    now += 11 * 60_000;
    await notes.refresh(request('run-4'), 'qwen', model);
    assert.equal(model.calls.length, 2, 'retried after the cooldown');
  }
});

test('no call without a summary, for a short chat, or when little was added', async () => {
  const model = gateway();
  await new ContextNotes(async () => dialog).refresh({ ...request(), messages: [kept] }, 'qwen', model);
  await new ContextNotes(async () => [dialog[0]]).refresh(request(), 'qwen', model);
  await new ContextNotes(async () => undefined).refresh(request(), 'qwen', model);
  assert.equal(model.calls.length, 0);
  const notes = new ContextNotes(async () => dialog);
  await notes.refresh(request(), 'qwen', model);
  await notes.refresh(request('run-2'), 'qwen', model);
  assert.equal(model.calls.length, 1);
});

test('models with provider-side fallbacks are skipped unless those are off', async () => {
  assert.equal(staysOnModel('anthropic', 'claude-opus-5-6', {}), true);
  assert.equal(staysOnModel('anthropic', 'claude-opus-5-5', {}), false);
  assert.equal(staysOnModel('anthropic', 'claude-opus-5-5', { VIPER_MODEL_FALLBACKS: 'false' }), true);
  assert.equal(staysOnModel('qwen', 'deepseek-v4.1-flash-1214', {}), true);
});

test('note runs use low effort and leave the effort of real runs alone', async () => {
  const active = async () => true;
  const lookup = withNoteEffort(Object.assign(async () => 'high', { active }));
  assert.equal(await lookup('run-context-note-x'), 'low');
  assert.equal(await lookup('run-1'), 'high');
  assert.equal(lookup.active, active);
});

test('the loader is bound to the owner, reads chat text only and redacts secrets', async () => {
  const queries = [];
  const db = { query: async (sql, values) => {
    queries.push({ sql, values });
    return { rows: queries.length === 1 ? [{ position: 7 }] : [
      { id: 'message-1', role: 'user', content: JSON.stringify([{ type: 'text', text: 'password: rahasia123\n{"kind":"viper_input_origin_v1","channel":"telegram"}' }]) },
      { id: 'message-2', role: 'assistant', content: JSON.stringify([{ type: 'reasoning', text: 'x' }]) }] };
  } };
  const rows = await createDialogLoader(db)(scope, 'conversation-a', 'message-9');
  assert.deepEqual(rows, [{ id: 'message-1', role: 'user', text: 'password: [REDACTED]' }]);
  assert.match(queries[1].sql, /actor_id = \$1[\s\S]*role IN \('user', 'assistant'\)/);
  assert.deepEqual(queries[1].values, ['actor-a', 'app-a', '', 'conversation-a', 7]);
});

test('the wrapped gateway answers without waiting for the note', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const seen = [];
  const inner = { capabilities: { contentTypes: ['text'] }, generate: async req => {
    seen.push(String(req.runId));
    return String(req.runId).startsWith('run-context-note-') ? pending : final('jawaban');
  } };
  const smart = wrapSmartModel({ provider: 'qwen', model: 'selected-model', gateway: inner }, { notes: new ContextNotes(async () => dialog) });
  const result = await smart.gateway.generate(request());
  assert.equal(result.decision.content[0].text, 'jawaban');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(seen.length, 2);
  release(final('catatan'));
});

test('schema names of Viper envelopes are not listed as facts', () => {
  const excerpt = '[facts]\nuser id=message-1: viper_input_origin_v1\ntool id=message-2: 4353\ntool id=message-3: viper_workspace_v1';
  const [message] = projectHistorySummary([{ id: 'context-a', role: 'user', content: [{ type: 'text',
    text: JSON.stringify({ kind: 'historical_excerpts_v1', omittedMessages: 3, excerpt }) }] }]);
  assert.doesNotMatch(message.content[0].text, /viper_\w+_v1/);
  assert.match(message.content[0].text, /tool id=message-2: 4353/);
});

test('off by default', () => {
  assert.equal(contextNotesEnabled({}), false);
  assert.equal(contextNotesEnabled({ VIPER_CONTEXT_NOTES: '1' }), true);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { wrapSmartModel } from '../src/runtime/smart-gateway.ts';
import { RUN_CONTEXT_ID } from '../src/runtime/run-context-placement.ts';

const capabilities = { toolCalling: true, streaming: false, structuredOutput: false, contentTypes: ['text'] };
const okResult = { ok: true, decision: { kind: 'final', content: [{ type: 'text', text: 'ok' }] },
  usage: { source: 'provider', inputTokens: 10, outputTokens: 1, totalTokens: 11 } };
const scope = { actorId: 'actor-a', appId: 'app-a' };

function history(user) {
  return [
    { id: 'sys-main', role: 'system', content: [{ type: 'text', text: 'Base instructions.' }] },
    { id: RUN_CONTEXT_ID, role: 'system', content: [{ type: 'text', text: 'Topik run.\nHari ini: uji' }] },
    { id: user, role: 'user', content: [{ type: 'text', text: 'Kerjakan tugas.' }] },
  ];
}
function request(messages, modelCallId, conversationId) {
  return { scope, conversationId, runId: `run-${modelCallId}`, stepId: 'step-1', modelCallId, model: 'm',
    messages, tools: [], maxOutputTokens: 100 };
}
function capturingBinding() {
  const captured = [];
  const inner = { capabilities, generate: async req => { captured.push(req); return okResult; } };
  return { captured, binding: { provider: 'anthropic', model: 'm', gateway: inner } };
}

test('projectObservations applies the smart pipeline (run context placed) so the engine budgets it', () => {
  const { binding } = capturingBinding();
  const smart = wrapSmartModel(binding);
  const messages = history('user-proj');
  const projected = smart.gateway.projectObservations(messages, request(messages, 'model_call-proj', 'conversation-proj'));
  assert.equal(projected.length, 2, 'the per-run system message is moved into the run-start user message');
  assert.equal(projected[0].id, 'sys-main');
  assert.equal(projected[1].id, 'user-proj');
  assert.match(projected[1].content[0].text, /^<viper_run_context>/);
});

test('generate forwards the already-projected request without re-injecting (no double notes)', async () => {
  const { captured, binding } = capturingBinding();
  const smart = wrapSmartModel(binding);
  const messages = history('user-hit');
  const base = request(messages, 'model_call-hit', 'conversation-hit');
  const projected = smart.gateway.projectObservations(messages, base);
  const result = await smart.gateway.generate({ ...base, messages: projected }, {});
  assert.equal(result.ok, true);
  assert.equal(captured.length, 1);
  assert.deepEqual(captured[0].messages, projected, 'generate must not transform messages the engine already projected');
});

test('generate falls back to the pipeline when called without a prior projection', async () => {
  const { captured, binding } = capturingBinding();
  const smart = wrapSmartModel(binding);
  const messages = history('user-fallback');
  const result = await smart.gateway.generate(request(messages, 'model_call-fallback', 'conversation-fallback'), {});
  assert.equal(result.ok, true);
  assert.equal(captured[0].messages.length, 2, 'the fallback still places the run context');
  assert.match(captured[0].messages[1].content[0].text, /^<viper_run_context>/);
});

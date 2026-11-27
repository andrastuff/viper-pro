import test from "node:test";
import assert from "node:assert/strict";
import { AntigravityGateway } from "../src/models/antigravity/gateway.ts";

test("gateway delegates tool choice to Viper and resumes with the saved signature", async () => {
  const signatures = new Map(), store = { save: async (scope, conversation, id, value) => signatures.set(id, value),
    load: async (scope, conversation, id) => signatures.get(id) ?? null };
  let calls = 0;
  const client = { generate: async (scope, model, request) => {
    calls++;
    if (calls === 1) return { response: { candidates: [{ finishReason: 'STOP', content: { parts: [
      { functionCall: { name: 'lookup', args: { x: 1 } }, thoughtSignature: 'signed' }] } }] } };
    assert.equal(request.contents[1].parts[0].thoughtSignature, 'signed');
    return { response: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'done' }] } }] } };
  } };
  const gateway = new AntigravityGateway(client, store);
  const request = { scope: { actorId: 'alice', appId: 'app' }, conversationId: 'c', modelCallId: 'm', model: 'model',
    maxOutputTokens: 100, tools: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'find' }] }] };
  const first = await gateway.generate(request); assert.equal(first.ok, true); assert.equal(first.decision.kind, 'tool_calls');
  const call = first.decision.calls[0];
  const second = await gateway.generate({ ...request, messages: [...request.messages, { role: 'assistant', content: [], toolCalls: [call] },
    { role: 'tool', toolCallId: call.id, outcome: 'success', content: [{ type: 'text', text: 'value' }] }] });
  assert.equal(second.ok, true); assert.equal(second.decision.kind, 'final');
});

test("cancellation while persisting a signature never returns an executable tool call", async () => {
  const controller = new AbortController();
  const gateway = new AntigravityGateway({ generate: async () => ({ response: { candidates: [{ finishReason: 'STOP', content: { parts: [
    { functionCall: { name: 'lookup', args: {} }, thoughtSignature: 'signed' }] } }] } }) },
  { save: async () => { controller.abort(); }, load: async () => null });
  const result = await gateway.generate({ scope: { actorId: 'a', appId: 'app' }, conversationId: 'c', modelCallId: 'm', model: 'model',
    maxOutputTokens: 100, tools: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'find' }] }] }, { signal: controller.signal });
  assert.equal(result.ok, false); assert.equal(result.error.code, 'cancelled');
});

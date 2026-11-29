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

const baseRequest = { scope: { actorId: 'a', appId: 'app' }, conversationId: 'c', modelCallId: 'm', model: 'model',
  maxOutputTokens: 100, tools: [], messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] };
const store = { save: async () => {}, load: async () => null };

test("transient Antigravity failures are retried once wrapped; a long quota reset and a safety block are not", async () => {
  const { ResilientModelGateway } = await import("../src/models/resilient-gateway.ts");
  const clock = { now: () => 0 };
  const opts = { idleTimeoutMs: 60_000, retries: 2, backoffMs: 1, sleep: async () => {} };
  const ok = { response: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'done' }] } }] } };
  const flaky = (failures) => { let n = 0; return { calls: () => n, generate: async (...args) => { n++; const f = failures[n - 1]; if (f) { if (f instanceof Error) throw f; return f; } assert.equal(args.length >= 4, true); return ok; } }; };

  const dropped = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
  const network = flaky([dropped, { response: { candidates: [{ finishReason: 'MALFORMED_FUNCTION_CALL' }] } }]);
  const healed = await new ResilientModelGateway(new AntigravityGateway(network, store), clock, opts).generate(baseRequest);
  assert.equal(healed.ok, true);
  assert.equal(network.calls(), 3);

  const quota = flaky([new Error("Antigravity request failed (HTTP 429): RESOURCE_EXHAUSTED - Individual quota reached. Resets in 2h50m41s.")]);
  const limited = await new ResilientModelGateway(new AntigravityGateway(quota, store), clock, opts).generate(baseRequest);
  assert.equal(limited.ok, false); assert.equal(limited.error.code, 'rate_limited'); assert.equal(quota.calls(), 1);

  const safety = flaky([{ response: { candidates: [{ finishReason: 'SAFETY' }] } }]);
  const blocked = await new ResilientModelGateway(new AntigravityGateway(safety, store), clock, opts).generate(baseRequest);
  assert.equal(blocked.ok, false); assert.equal(safety.calls(), 1);
});

test("a dropped connection reports its system code instead of a bare 'request failed'", async () => {
  const dropped = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
  const result = await new AntigravityGateway({ generate: async () => { throw dropped; } }, store).generate(baseRequest);
  assert.equal(result.error.code, 'transport');
  assert.match(result.error.message, /TypeError.*ECONNRESET/);
  assert.equal(result.error.retryable, true);
});

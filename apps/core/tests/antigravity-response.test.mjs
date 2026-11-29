import test from "node:test";
import assert from "node:assert/strict";
import { interpretAntigravityResponse } from "../src/models/antigravity/response.ts";

const scope = { actorId: 'alice', appId: 'app' };
const reply = parts => ({ response: { candidates: [{ finishReason: 'STOP', content: { parts } }] } });

test("tool call stores provider signature separately before returning a bounded engine ID", async () => {
  const records = [], store = { save: async (...args) => { records.push(args); } };
  const result = await interpretAntigravityResponse(reply([{ functionCall: { name: 'test_tool', args: { x: 1 }, id: 'native' },
    thoughtSignature: 's'.repeat(500) }]), scope, 'conversation', store);
  assert.equal(result.decision.kind, 'tool_calls');
  assert.ok(result.decision.calls[0].id.length < 256);
  assert.equal(JSON.parse(records[0][3]).signature.length, 500);
  assert.equal(records[0][2], result.decision.calls[0].id);
});

test("an unsigned call still runs but stores nothing (history replays it as text); incomplete responses still fail", async () => {
  const store = { save: async () => { throw new Error('must not store'); } };
  const result = await interpretAntigravityResponse(reply([{ functionCall: { name: 'x', args: {} } }]), scope, 'c', store);
  assert.equal(result.decision.kind, 'tool_calls');
  assert.equal(result.decision.calls[0].name, 'x');
  await assert.rejects(interpretAntigravityResponse({ response: { candidates: [{ finishReason: 'MAX_TOKENS' }] } }, scope, 'c', store), /output limit/);
  await assert.rejects(interpretAntigravityResponse({ response: { candidates: [{ finishReason: 'MALFORMED_FUNCTION_CALL' }] } }, scope, 'c', store), /incomplete or blocked \(MALFORMED_FUNCTION_CALL\)/);
});

test("a signature Gemini put on an earlier thought/text part is used for the first unsigned call only", async () => {
  const records = [], store = { save: async (...args) => { records.push(args); } };
  const result = await interpretAntigravityResponse(reply([
    { text: 'thinking', thought: true, thoughtSignature: 'sig-thought' },
    { functionCall: { name: 'a', args: {}, id: 'p1' } },
    { functionCall: { name: 'b', args: {}, id: 'p2' } },
  ]), scope, 'c', store);
  assert.equal(result.decision.calls.length, 2);
  assert.deepEqual(JSON.parse(records[0][3]), { signature: 'sig-thought', providerId: 'p1' });
  assert.deepEqual(JSON.parse(records[1][3]), { signature: null, batchSibling: true, providerId: 'p2' });
});

test("usage reports Gemini cachedContentTokenCount as cacheReadTokens (and omits it when absent or invalid)", async () => {
  const store = { save: async () => {} };
  const withUsage = usageMetadata => ({ response: { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'hi' }] } }], usageMetadata } });
  const cached = await interpretAntigravityResponse(withUsage({ promptTokenCount: 1000, candidatesTokenCount: 10, totalTokenCount: 1010, cachedContentTokenCount: 800 }), scope, 'c', store);
  assert.equal(cached.usage.cacheReadTokens, 800);
  assert.equal(cached.usage.inputTokens, 1000);
  const plain = await interpretAntigravityResponse(withUsage({ promptTokenCount: 1000, candidatesTokenCount: 10, totalTokenCount: 1010 }), scope, 'c', store);
  assert.equal('cacheReadTokens' in plain.usage, false);
  const bogus = await interpretAntigravityResponse(withUsage({ promptTokenCount: 100, candidatesTokenCount: 10, totalTokenCount: 110, cachedContentTokenCount: 500 }), scope, 'c', store);
  assert.equal('cacheReadTokens' in bogus.usage, false);
});

test("parallel tool calls accept unsigned siblings only when the first call carries a signature", async () => {
  const records = [], store = { save: async (...args) => { records.push(args); } };
  const result = await interpretAntigravityResponse(reply([
    { functionCall: { name: 'first_tool', args: { a: 1 }, id: 'p1' }, thoughtSignature: 'sig-first' },
    { functionCall: { name: 'second_tool', args: { b: 2 }, id: 'p2' } },
  ]), scope, 'conv', store);
  assert.equal(result.decision.kind, 'tool_calls');
  assert.equal(result.decision.calls.length, 2);
  assert.equal(JSON.parse(records[0][3]).signature, 'sig-first');
  assert.deepEqual(JSON.parse(records[1][3]), { signature: null, batchSibling: true, providerId: 'p2' });
});

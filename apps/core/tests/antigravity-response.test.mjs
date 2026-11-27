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

const withUsage = usageMetadata => ({ response: { usageMetadata, candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'ok' }] } }] } });
const noStore = { save: async () => undefined };

test("usage reports cachedContentTokenCount as cacheReadTokens", async () => {
  const result = await interpretAntigravityResponse(withUsage({ promptTokenCount: 1000, candidatesTokenCount: 20, totalTokenCount: 1020, cachedContentTokenCount: 800 }), scope, 'c', noStore);
  assert.equal(result.usage.source, 'provider');
  assert.equal(result.usage.inputTokens, 1000);
  assert.equal(result.usage.cacheReadTokens, 800);
});

test("usage omits cacheReadTokens when absent or inconsistent", async () => {
  const base = { promptTokenCount: 1000, candidatesTokenCount: 20, totalTokenCount: 1020 };
  const absent = await interpretAntigravityResponse(withUsage(base), scope, 'c', noStore);
  assert.equal('cacheReadTokens' in absent.usage, false);
  const tooBig = await interpretAntigravityResponse(withUsage({ ...base, cachedContentTokenCount: 5000 }), scope, 'c', noStore);
  assert.equal('cacheReadTokens' in tooBig.usage, false);
  const negative = await interpretAntigravityResponse(withUsage({ ...base, cachedContentTokenCount: -1 }), scope, 'c', noStore);
  assert.equal('cacheReadTokens' in negative.usage, false);
});

test("rejects unsigned or incomplete calls instead of executing them", async () => {
  const store = { save: async () => { throw new Error('must not store'); } };
  await assert.rejects(interpretAntigravityResponse(reply([{ functionCall: { name: 'x', args: {} } }]), scope, 'c', store), /signature missing/);
  await assert.rejects(interpretAntigravityResponse({ response: { candidates: [{ finishReason: 'MAX_TOKENS' }] } }, scope, 'c', store), /incomplete/);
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

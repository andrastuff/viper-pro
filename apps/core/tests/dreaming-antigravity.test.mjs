import assert from "node:assert/strict";
import { test } from "node:test";
import { parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { createAntigravityDreamExtractor, createGatewayDreamExtractor } from "../src/dreaming/antigravity.ts";
import { probeDreamModel } from "../src/dreaming/probe.ts";
import { defaultDreamingSettings } from "../src/dreaming/contracts.ts";

const scope = scopeFromAuthenticatedIdentity({ actorId: parseId("actor", "fixture"), appId: parseId("app", "viper-pro") });
const usage = { source: "provider", inputTokens: 300, outputTokens: 100, totalTokens: 400 };
const input = { scope, provider: "antigravity", model: "gemini-fixture", maxTokens: 4096,
  signal: new AbortController().signal, evidence: [{ id: "m1", conversationId: "c1",
    text: "Project uses SQLite.", observedAt: "2026-11-28T00:00:00.000Z" }] };

test("Antigravity Dreaming pins model and owner, sends no tools, and enforces budget", async () => {
  let response = { ok: true, usage, decision: { kind: "final", content: [{ type: "text", text: '{"drafts":[]}' }] } };
  const requests = [];
  const extract = createAntigravityDreamExtractor({ generate: async (req, options) => {
    requests.push({ req, options }); return response;
  } });
  assert.deepEqual(await extract(input), { drafts: [], tokens: 400 });
  response = { ...response, decision: { kind: "final", content: [{ type: "text", text: '\`\`\`json\n{"drafts":[]}\n\`\`\`' }] } };
  assert.deepEqual(await extract(input), { drafts: [], tokens: 400 });
  assert.equal(requests[0].req.scope, scope);
  assert.equal(requests[0].req.model, input.model);
  assert.deepEqual(requests[0].req.tools, []);
  assert.equal(requests[0].req.maxOutputTokens, 1024);
  assert.equal(requests[0].options.signal, input.signal);
  await assert.rejects(extract({ ...input, maxTokens: 1000 }), { reason: "budget_exhausted" });
  response = { ...response, usage: { ...usage, totalTokens: null } };
  await assert.rejects(extract(input), { reason: "budget_exhausted" });
  response = { ...response, usage: { ...usage, totalTokens: 1 } };
  await assert.rejects(extract(input), { reason: "budget_exhausted" });
  response = { ...response, usage: { ...usage, inputTokens: -1 } };
  await assert.rejects(extract(input), { reason: "budget_exhausted" });
  response = { ...response, usage, decision: { kind: "tool_calls", calls: [], content: [] } };
  await assert.rejects(extract(input), { reason: "invalid_output" });
  response = { ...response, decision: { kind: "final", content: [{ type: "text", text: '{"drafts":[],"extra":true}' }] } };
  await assert.rejects(extract(input), { reason: "invalid_output" });
});

test("gateway selection uses the requested provider and probe sends only synthetic evidence", async () => {
  const seen = [];
  const extract = createGatewayDreamExtractor((provider, model) => ({ generate: async req => {
    seen.push({ provider, model, req });
    return { ok: true, usage, decision: { kind: "final", content: [{ type: "text", text: JSON.stringify({ drafts: [{
      kind: "fact", summary: "Project Example uses SQLite.", rationale: "Stated by user.",
      citations: [{ id: "probe-message", excerpt: "Project Example uses SQLite" }],
    }] }) }] } };
  } }));
  for (const provider of ["anthropic", "gemini", "antigravity", "chatgpt", "openai", "qwen"]) {
    const settings = { ...defaultDreamingSettings("personal", "UTC"), enabled: true, model: { provider, model: "fixture-model" } };
    assert.equal(await probeDreamModel(extract, scope, settings), true);
  }
  assert.deepEqual(seen.map(item => item.provider), ["anthropic", "gemini", "antigravity", "chatgpt", "openai", "qwen"]);
  assert.ok(seen.every(item => item.model === "fixture-model" && item.req.scope === scope && item.req.tools.length === 0));
  assert.ok(seen.every(item => JSON.stringify(item.req.messages).includes("probe-message")));
  const bad = async () => ({ drafts: [{ kind: "fact", summary: "SQLite", rationale: "fake", citations: [{ id: "foreign", excerpt: "Project Example uses SQLite" }] }], tokens: 20 });
  assert.equal(await probeDreamModel(bad, scope, { ...defaultDreamingSettings("personal", "UTC"), model: { provider: "qwen", model: "x" } }), false);
});

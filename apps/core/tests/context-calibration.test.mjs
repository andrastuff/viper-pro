import assert from "node:assert/strict";
import test from "node:test";
import { approximateRequestTokens, contextCalibration } from "../src/models/context-calibration.ts";
import { resolveModelContextBudget } from "../src/models/context-window.ts";
import { wrapSmartModel } from "../src/runtime/smart-gateway.ts";
import { archivedMessage } from "../src/conversations/archive.ts";

test("model usage calibrates the automatic compaction target after deduplication", async () => {
  const model = "fixture-context-calibration";
  const sent = [];
  const binding = wrapSmartModel({ provider: "anthropic", model, gateway: {
    generate: async request => {
      sent.push(request);
      const inputTokens = Math.ceil(approximateRequestTokens(request) * 2.5);
      return { ok: true, decision: { kind: "final", content: [] }, usage: { source: "provider", inputTokens, outputTokens: 10 } };
    },
  } });
  const messages = [{ id: "u", role: "user", content: [{ type: "text", text: "Finish the report." }] }];
  const content = [{ type: "text", text: "alpha ".repeat(40000) }];
  for (let i = 0; i < 4; i++) {
    messages.push({ id: `a${i}`, role: "assistant", content: [], toolCalls: [{ id: `c${i}`, name: "os__os_file_read", arguments: { path: "report.txt" } }] });
    messages.push({ id: `t${i}`, role: "tool", toolCallId: `c${i}`, outcome: "success", content });
  }
  const request = { model, conversationId: "fixture-context", runId: "fixture-run", modelCallId: "call", tools: [],
    messages };
  assert.equal(resolveModelContextBudget("anthropic", model).compactAtTokens, 102_000);
  for (let i = 0; i < 3; i++) await binding.gateway.generate({ ...request, modelCallId: "call-" + i });
  const calibrated = resolveModelContextBudget("anthropic", model).compactAtTokens;
  assert.ok(calibrated > 70_000 && calibrated < 85_000, `calibrated target was ${calibrated}`);
  assert.ok(approximateRequestTokens(sent[0]) < approximateRequestTokens(request) * 0.26);
  assert.deepEqual(sent[0].messages[2].content, content);
  assert.equal(resolveModelContextBudget("qwen", model).compactAtTokens, 102_000);
  assert.equal(resolveModelContextBudget("anthropic", model).windowTokens, 1_000_000);
  assert.equal(resolveModelContextBudget("qwen", "qwen-image-3.0").compactAtTokens, 55_705);
  contextCalibration.observe("anthropic", model, 0, 999999);
  assert.equal(resolveModelContextBudget("anthropic", model).compactAtTokens, calibrated);
});

test("archived evidence can be paged without leaking a credential across the split", () => {
  const content = [{ type: "text", text: "a".repeat(1988) + " password: synthetic-credential\nTAIL" },
    { type: "text", text: "-----BEGIN PRIVATE KEY-----\nsynthetic-key" },
    { type: "text", text: "-----END PRIVATE KEY-----" },
    { type: "json", data: { apiKey: "synthetic-json-secret", evidence: "complete" } }];
  const calls = [{ name: "os_file_read", arguments: { path: "report.txt", token: "synthetic-argument" } }];
  const first = archivedMessage(content, 0, calls);
  const second = archivedMessage(content, first.nextOffset, calls);
  assert.equal(second.nextOffset, null);
  const reconstructed = first.text + second.text;
  assert.doesNotMatch(reconstructed, /synthetic/);
  assert.match(reconstructed, /TAIL/);
  assert.match(reconstructed, /"evidence":"complete"/);
  assert.match(reconstructed, /"path":"report\.txt"/);
});

test("every compacted output gets a stable archive ID and the request includes one instruction", async () => {
  let sent;
  const binding = wrapSmartModel({ provider: "fixture", model: "fixture", gateway: {
    generate: async request => {
      sent = request;
      return { ok: true, decision: { kind: "final", content: [] }, usage: { source: "unavailable" } };
    },
  } });
  const messages = [
    { id: "u", role: "user", content: [{ type: "text", text: "Finish the report." }] },
    { id: "a", role: "assistant", content: [], toolCalls: [{ id: "c", name: "os__os_file_read", arguments: {} }] },
    { id: "archived-result", role: "tool", toolCallId: "c", outcome: "success",
      content: [{ type: "text", text: "[Tool output compacted (5300 bytes omitted)]" }] },
    { id: "old-assistant", role: "assistant", content: [],
      toolCalls: [{ id: "c2", name: "os__os_file_read", arguments: { _compacted: true } }] },
    { id: "result-two", role: "tool", toolCallId: "c2", outcome: "success",
      content: [{ type: "text", text: "[Tool output compacted (4100 bytes omitted)]\nKey facts:\n- 192.0.2.15" }] },
  ];
  const request = { model: "fixture", conversationId: "fixture-archive", runId: "fixture-archive-run", modelCallId: "call",
    messages, tools: [{ name: "os__conversation_read" }] };
  await binding.gateway.generate(request);
  assert.match(sent.messages[2].content.at(-1).text, /messageId=archived-result/);
  assert.match(sent.messages[2].content.at(-1).text, /fixture-archive/);
  assert.deepEqual(sent.messages.slice(0, 2), messages.slice(0, 2));
  assert.equal(sent.messages[3].content.at(-1).text, "Archive messageId=old-assistant.");
  assert.equal(sent.messages[4].content.at(-1).text, "Archive messageId=result-two.");
  const summary = { id: "context-test", role: "user", content: [{ type: "text", text: JSON.stringify({ kind: "historical_excerpts_v1", excerpt: "Archived section" }) }] };
  await binding.gateway.generate({ ...request, messages: [summary, ...messages] });
  assert.match(sent.messages[0].content.at(-1).text, /includeToolIndex/);
  assert.equal(sent.messages[3].content.at(-1).text, "Archive messageId=archived-result.");
  assert.equal(sent.messages[5].content.at(-1).text, "Archive messageId=result-two.");
  await binding.gateway.generate({ ...request, tools: [] });
  assert.deepEqual(sent.messages, messages);
});

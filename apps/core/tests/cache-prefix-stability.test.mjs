import assert from "node:assert/strict";
import test from "node:test";
import { wrapSmartModel } from "../src/runtime/smart-gateway.js";
import { compactConversationState } from "../src/runtime/compaction.js";
import { estimateTokens, underPrunePressure } from "../src/runtime/context-pressure.js";

function toolPair(index, name, text) {
  return [
    { id: `a-${index}`, role: "assistant", content: [], toolCalls: [{ id: `c-${index}`, name, arguments: { path: `src/f-${index}.ts` } }] },
    { id: `t-${index}`, role: "tool", toolCallId: `c-${index}`, outcome: "success", content: [{ type: "text", text }] },
  ];
}

function recordingModel() {
  const sent = [];
  const binding = {
    provider: "anthropic",
    model: "test",
    gateway: { capabilities: {}, generate: async (request) => { sent.push(request.messages); return {}; } },
  };
  return { sent, model: wrapSmartModel(binding, { contextWindow: 200_000 }) };
}

test("a small run sends every request as a byte-identical extension of the previous one (no mid-run cache rewrite)", async () => {
  const { sent, model } = recordingModel();
  const history = [
    { id: "viper-pro-instructions", role: "system", content: [{ type: "text", text: "rules" }] },
    { id: "u-1", role: "user", content: [{ type: "text", text: "audit the repo" }] },
  ];
  for (let step = 1; step <= 30; step++) {
    history.push(...toolPair(step, step % 2 ? "sandbox_exec" : "os_file_read", "X".repeat(2500)));
    await model.gateway.generate({ runId: "r1", modelCallId: `m${step}`, conversationId: "conv-1", messages: [...history], tools: [] });
  }
  for (let index = 1; index < sent.length; index++) {
    const previous = JSON.stringify(sent[index - 1]);
    const current = JSON.stringify(sent[index].slice(0, sent[index - 1].length));
    assert.equal(current, previous, `request ${index + 1} changed an earlier message`);
  }
});

test("pruning only starts under context pressure, measured without base64 media", () => {
  const screenshot = { id: "t-1", role: "tool", toolCallId: "c", outcome: "success", content: [{ type: "image", data: "A".repeat(2_000_000), mimeType: "image/png" }] };
  assert.ok(estimateTokens([screenshot]) < 5_000);
  assert.equal(underPrunePressure(60_000, 200_000), false);
  assert.equal(underPrunePressure(120_000, 200_000), true);
});

test("pre-turn compaction keeps the system messages and never starts the tail with an orphaned tool result", () => {
  const messages = [
    { id: "viper-pro-instructions", role: "system", content: [{ type: "text", text: "rules" }] },
    { id: "u-1", role: "user", content: [{ type: "text", text: "fix bug" }] },
    ...toolPair(1, "os_file_edit", "ok"),
    ...toolPair(2, "os_grep", "ok"),
    ...toolPair(3, "os_grep", "ok"),
    ...toolPair(4, "os_grep", "ok"),
  ];
  // keepRecent 3 would cut between a call and its result.
  const result = compactConversationState(messages, { keepRecent: 3 });
  assert.equal(result.compacted, true);
  assert.equal(result.messages[0].id, "viper-pro-instructions");
  const tail = result.messages.slice(2);
  assert.notEqual(tail[0].role, "tool");
  for (const message of tail.filter((m) => m.role === "tool")) {
    assert.ok(tail.some((m) => m.toolCalls?.some((call) => call.id === message.toolCallId)), "tool result kept without its call");
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { createProInstructionsV2 } from "../src/runtime/instructions-v2.js";
import { KEEP_RECENT_TOOL_MESSAGES, PRUNE_BATCH, applySmartContext } from "../src/runtime/smart-context.js";

function toolPair(index, name, args, outputText) {
  const callId = `call-${index}`;
  return [
    {
      id: `a-${index}`,
      role: "assistant",
      content: [],
      toolCalls: [{ id: callId, name, arguments: args }],
    },
    {
      id: `t-${index}`,
      role: "tool",
      toolCallId: callId,
      outcome: "success",
      content: [{ type: "text", text: outputText }],
    },
  ];
}

test("instructions-v2 keeps static prefix byte-identical and loads topics on demand", () => {
  const greeting = createProInstructionsV2({ userText: ["halo"], today: "2026-11-27" });
  const complex = createProInstructionsV2({
    userText: ["jalankan python untuk analisis csv dan buka browser"],
    today: "2026-11-27",
  });

  assert.equal(greeting.system, complex.system);
  assert.deepEqual(greeting.topics, []);
  assert.ok(complex.topics.includes("python"));
  assert.ok(complex.topics.includes("browsing"));
  assert.ok(greeting.dynamic.length < complex.dynamic.length);
});

test("smart-context prunes newly added noisy tools after KEEP_RECENT + PRUNE_BATCH while keeping recent steps intact", () => {
  const bigOutput = "X".repeat(2000);
  const noisyTools = ["sandbox_exec", "os_repo_map", "browser_snapshot", "os_docker_logs"];
  const total = KEEP_RECENT_TOOL_MESSAGES + PRUNE_BATCH;
  const messages = [{ id: "u-1", role: "user", content: [{ type: "text", text: "audit" }] }];

  for (let i = 1; i <= total; i++) {
    const tool = noisyTools[(i - 1) % noisyTools.length];
    messages.push(...toolPair(i, tool, { path: `src/file-${i}.ts` }, bigOutput));
  }

  // The test is about masking: ask for it explicitly instead of relying on the default (off since 2026-11-30).
  const { messages: pruned } = applySmartContext(messages, { observationMasking: true });
  const toolResults = pruned.filter((m) => m.role === "tool");
  assert.equal(toolResults.length, total);

  // First PRUNE_BATCH results are summarized
  for (let i = 0; i < PRUNE_BATCH; i++) {
    const text = toolResults[i].content[0].text;
    assert.match(text, /^\[Ringkas langkah lama #/);
    assert.ok(text.length < 200);
  }

  // Latest KEEP_RECENT_TOOL_MESSAGES results remain 100% intact
  for (let i = PRUNE_BATCH; i < total; i++) {
    assert.equal(toolResults[i].content[0].text, bigOutput);
  }
});

test("the model always gets its tools: engine aliases and the engine's own discovery survive the lazy tool surface", async () => {
  const { wrapSmartModel } = await import("../src/runtime/smart-gateway.js");
  const { CORE_PINNED_TOOLS } = await import("../src/config/core-tools.js");
  // What the engine sends with discovery on: its search tool plus every pinned tool, namespaced by connection.
  const tools = ["viper__search_tools", ...CORE_PINNED_TOOLS.map((name) => `os__${name}`)].map((name) => ({ name, description: name, inputSchema: { type: "object" } }));
  assert.ok(tools.length > 25);
  let sent;
  const model = wrapSmartModel({ provider: "anthropic", model: "m", gateway: { capabilities: {}, generate: async (request) => { sent = request.tools; return {}; } } });
  await model.gateway.generate({ runId: "r", modelCallId: "c", conversationId: "k", messages: [{ id: "u", role: "user", content: [{ type: "text", text: "hi" }] }], tools });
  assert.equal(sent.length, tools.length);

  // Without engine discovery, a long aliased list is narrowed to the core tools, matched by their bare names, never to nothing.
  const many = Array.from({ length: 40 }, (_, i) => ({ name: `hub__extra_${i}`, description: "x", inputSchema: { type: "object" } }));
  await model.gateway.generate({ runId: "r2", modelCallId: "c", conversationId: "k2", messages: [{ id: "u", role: "user", content: [{ type: "text", text: "hi" }] }],
    tools: [...many, { name: "os__os_file_read", description: "r", inputSchema: { type: "object" } }] });
  assert.deepEqual(sent.map((t) => t.name), ["os__os_file_read"]);
  await model.gateway.generate({ runId: "r3", modelCallId: "c", conversationId: "k3", messages: [{ id: "u", role: "user", content: [{ type: "text", text: "hi" }] }], tools: many });
  assert.equal(sent.length, many.length);
});

import assert from "node:assert/strict";
import test from "node:test";
import { createProInstructionsV2 } from "../src/runtime/instructions-v2.js";
import { applySmartContext } from "../src/runtime/smart-context.js";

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

test("smart-context keeps unique old and recent observations even if large", () => {
  const bigOutput = "X".repeat(2000);
  const noisyTools = ["sandbox_exec", "os_repo_map", "browser_snapshot", "os_docker_logs"];
  const total = 8;
  const messages = [{ id: "u-1", role: "user", content: [{ type: "text", text: "audit" }] }];

  for (let i = 1; i <= total; i++) {
    const tool = noisyTools[(i - 1) % noisyTools.length];
    messages.push(...toolPair(i, tool, { path: `src/file-${i}.ts` }, bigOutput + i));
  }

  const toolResults = applySmartContext(messages).messages.filter(m => m.role === "tool");
  assert.deepEqual(toolResults.map(m => m.content[0].text), Array.from({ length: total }, (_, i) => bigOutput + (i + 1)));
});

test("the model always gets its tools: engine aliases and the engine's own discovery reach the model untouched", async () => {
  const { wrapSmartModel } = await import("../src/runtime/smart-gateway.js");
  const { CORE_PINNED_TOOLS } = await import("../src/config/core-tools.js");
  // What the engine sends with discovery on: its search tool plus every pinned tool, namespaced by connection.
  const tools = ["viper__search_tools", ...CORE_PINNED_TOOLS.map((name) => `os__${name}`)].map((name) => ({ name, description: name, inputSchema: { type: "object" } }));
  assert.ok(tools.length > 25);
  let sent;
  const model = wrapSmartModel({ provider: "anthropic", model: "m", gateway: { capabilities: {}, generate: async (request) => { sent = request.tools; return {}; } } });
  await model.gateway.generate({ runId: "r", modelCallId: "c", conversationId: "k", messages: [{ id: "u", role: "user", content: [{ type: "text", text: "hi" }] }], tools });
  assert.equal(sent.length, tools.length);
});

import assert from "node:assert/strict";
import test from "node:test";
import { parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { CORE_PINNED_TOOLS } from "../src/config/core-tools.ts";
import { createProModelBinding, parseProModelConfig } from "../src/models/binding.ts";
import { compactToolsFor, DASHSCOPE_EAGER_TOOLS } from "../src/models/compact-tools.ts";

test("compact tools are for DashScope only and the env var turns them off", () => {
  assert.deepEqual(compactToolsFor("qwen", {}), { eagerNames: DASHSCOPE_EAGER_TOOLS });
  assert.ok(compactToolsFor("qwen", { VIPER_COMPACT_TOOLS: "1" }));
  for (const value of ["0", " off ", "FALSE", "no"]) assert.equal(compactToolsFor("qwen", { VIPER_COMPACT_TOOLS: value }), undefined);
  for (const provider of ["ollama", undefined]) assert.equal(compactToolsFor(provider, {}), undefined);
});

test("every eager DashScope tool is pinned or built in, so none is silently missing", () => {
  const builtIn = new Set(["viper_ask_user", "agent_spawn", "agent_wait"]);
  assert.deepEqual(DASHSCOPE_EAGER_TOOLS.filter(name => !CORE_PINNED_TOOLS.includes(name) && !builtIn.has(name)), []);
});

test("a DashScope binding really sends the dispatcher instead of the rare schemas", async () => {
  const original = globalThis.fetch, bodies = [];
  globalThis.fetch = async (_url, init) => { bodies.push(JSON.parse(String(init?.body))); return new Response("{}", { status: 400 }); };
  try {
    const config = parseProModelConfig({ VIPER_MODEL_PROVIDER: "qwen", VIPER_QWEN_MODEL: "deepseek-v4.1-flash", DASHSCOPE_API_KEY: "fixture" });
    const binding = createProModelBinding(config, { now: () => Date.now() }, undefined, undefined, false);
    const tool = name => ({ name, description: name, inputSchema: { type: "object", properties: {} } });
    const tools = [tool("viper__search_tools"), ...CORE_PINNED_TOOLS.map(name => tool(`os__${name}`))];
    await binding.gateway.generate({ scope: scopeFromAuthenticatedIdentity({ actorId: parseId("actor", "a"), appId: parseId("app", "p") }), conversationId: "c", runId: "r", stepId: "s", modelCallId: "m",
      model: "deepseek-v4.1-flash", maxOutputTokens: 10, tools, stableToolCount: tools.length,
      messages: [{ id: "u", role: "user", content: [{ type: "text", text: "hi" }] }] });
    const names = bodies[0].tools.map(item => item.function.name);
    assert.ok(names.includes("os__os_grep") && names.includes("viper__call_tool"));
    assert.ok(!names.includes("os__skill_patch"));
    assert.match(bodies[0].tools.at(-1).function.description, /os__skill_patch\{/);
  } finally { globalThis.fetch = original; }
});

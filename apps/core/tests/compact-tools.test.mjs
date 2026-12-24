import assert from "node:assert/strict";
import test from "node:test";
import { parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { CORE_EAGER_TOOLS, CORE_PINNED_TOOLS, ENGINE_EAGER_TOOLS } from "../src/config/core-tools.ts";
import { ANTHROPIC_EAGER_TOOLS } from "../src/models/anthropic-search-replay.ts";
import { createProModelBinding, parseProModelConfig } from "../src/models/binding.ts";
import { compactTools } from "../src/models/compact-tools.ts";
import { DynamicModelManager } from "../src/models/dynamic.ts";

test("every model gets the one global list and the env var turns it off", () => {
  for (const env of [{}, { VIPER_COMPACT_TOOLS: "1" }]) assert.deepEqual(compactTools(env), { eagerNames: CORE_EAGER_TOOLS });
  for (const value of ["0", " off ", "FALSE", "no"]) assert.equal(compactTools({ VIPER_COMPACT_TOOLS: value }), undefined);
  assert.deepEqual(ANTHROPIC_EAGER_TOOLS.map(name => name.replace(/^os__/, "")), [...CORE_EAGER_TOOLS]);
});

test("every eager tool is pinned or built in, so none is missing or loaded mid-run", () => {
  assert.equal(new Set(CORE_EAGER_TOOLS).size, CORE_EAGER_TOOLS.length);
  assert.deepEqual(CORE_EAGER_TOOLS.filter(name => !CORE_PINNED_TOOLS.includes(name) && !ENGINE_EAGER_TOOLS.includes(name)), []);
});

const tool = name => ({ name, description: name, inputSchema: { type: "object", properties: {} } });
const catalog = [tool("viper__search_tools"), ...ENGINE_EAGER_TOOLS.map(tool), ...CORE_PINNED_TOOLS.map(name => tool(`os__${name}`))];
const request = model => ({ scope: scopeFromAuthenticatedIdentity({ actorId: parseId("actor", "a"), appId: parseId("app", "p") }), conversationId: "c",
  runId: "r", stepId: "s", modelCallId: "m", model, maxOutputTokens: 10, tools: catalog, stableToolCount: catalog.length,
  messages: [{ id: "u", role: "user", content: [{ type: "text", text: "hi" }] }] });
/** Tool names in any provider's request body. */
const sentNames = body => (body.tools ?? []).map(item => item.function?.name ?? item.name);

test("every provider sends the same short list", async () => {
  const original = globalThis.fetch, bodies = [];
  globalThis.fetch = async (input, init) => {
    bodies.push(JSON.parse(String(init?.body ?? (input instanceof Request ? await input.text() : "{}"))));
    return new Response("{}", { status: 400 });
  };
  try {
    const providers = {
      qwen: { VIPER_QWEN_MODEL: "deepseek-v4.1-flash", DASHSCOPE_API_KEY: "fixture" },
      openai: { VIPER_OPENAI_MODEL: "gpt-5", OPENAI_API_KEY: "fixture" },
      gemini: { VIPER_GEMINI_MODEL: "gemini-3.8-flash", GEMINI_API_KEY: "fixture" },
      ollama: { VIPER_OLLAMA_MODEL: "llama3" },
      anthropic: { VIPER_MODEL: "claude-opus-5-5", ANTHROPIC_API_KEY: "fixture" },
    };
    const expected = ["viper__call_tool", "viper__search_tools", ...ANTHROPIC_EAGER_TOOLS].sort();
    for (const [provider, env] of Object.entries(providers)) {
      const config = parseProModelConfig({ VIPER_MODEL_PROVIDER: provider, ...env });
      bodies.length = 0;
      const result = await createProModelBinding(config, { now: () => Date.now() }, undefined, undefined, false).gateway.generate(request(config.model));
      assert.equal(bodies.length > 0, true, `${provider}: ${JSON.stringify(result)}`);
      assert.deepEqual(sentNames(bodies[0]).sort(), expected, provider);
    }
  } finally { globalThis.fetch = original; }
});

test("the ChatGPT and Antigravity bridges send it too", async () => {
  const seen = [];
  const bridge = { capabilities: { toolCalling: true, streaming: true, structuredOutput: false, contentTypes: ["text"] },
    generate: async input => { seen.push(input.tools.map(item => item.name)); return { ok: false, error: { code: "unknown", message: "x", retryable: false }, usage: {} }; } };
  const manager = new DynamicModelManager({ now: () => Date.now() }, undefined, bridge, bridge);
  for (const provider of ["chatgpt", "antigravity"]) await manager.instantiateBinding(provider, "any").gateway.generate(request("any"));
  assert.equal(seen.length, 2);
  for (const names of seen) assert.equal(names.length, CORE_EAGER_TOOLS.length + 2);
});

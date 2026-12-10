import assert from "node:assert/strict";
import test from "node:test";
import { getProviderCatalog, hideUnconfiguredModels } from "../src/models/catalog.ts";
import {
  DEFAULT_ENDPOINTS,
  fillDefaultEndpoints,
  resolveEndpointEntry,
  resolveQwenEndpointForKey,
} from "../src/models/endpoints.ts";
import { detectProviderModels } from "../src/models/remote.ts";

test("endpoint precedence: .env overrides config, empty .env uses config, empty config uses default", () => {
  const cfg = fillDefaultEndpoints({
    openai: "https://custom-config.example.com/v1",
    qwenTokenPlan: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
  });

  assert.equal(
    resolveEndpointEntry("openai", { OPENAI_BASE_URL: "https://env-override.example.com/v1" }, cfg),
    "https://env-override.example.com/v1",
  );
  assert.equal(
    resolveEndpointEntry("openai", { OPENAI_BASE_URL: "" }, cfg),
    "https://custom-config.example.com/v1",
  );
  assert.equal(
    resolveEndpointEntry("anthropic", {}, fillDefaultEndpoints()),
    DEFAULT_ENDPOINTS.anthropic,
  );
  assert.equal(
    resolveQwenEndpointForKey("sk-sp-key", {}, cfg),
    "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
  );
});

test("detectProviderModels auto-detects live models across all API providers", async () => {
  const ant = await detectProviderModels("anthropic", { ANTHROPIC_API_KEY: "sk-ant-test" }, async () =>
    Response.json({ data: [{ id: "claude-sonnet-5-5", display_name: "Claude Sonnet 5.5" }, { id: "claude-new-model" }] }),
  );
  assert.equal(ant.ok, true);
  assert.deepEqual(ant.models.map((m) => m.id), ["claude-sonnet-5-5", "claude-new-model"]);

  const gem = await detectProviderModels("gemini", { GEMINI_API_KEY: "ai-test" }, async () =>
    Response.json({ data: [{ id: "gemini-3.8-flash" }, { id: "gemini-embedding-001" }] }),
  );
  assert.equal(gem.ok, true);
  assert.deepEqual(gem.models.map((m) => m.id), ["gemini-3.8-flash"]);

  const oai = await detectProviderModels("openai", { OPENAI_API_KEY: "sk-test" }, async () =>
    Response.json({ data: [{ id: "gpt-4.1" }, { id: "whisper-1" }] }),
  );
  assert.equal(oai.ok, true);
  assert.deepEqual(oai.models.map((m) => m.id), ["gpt-4.1"]);
});

test("hideUnconfiguredModels leaves unconfigured providers with empty model lists", () => {
  const saved = { ...process.env };
  try {
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
    delete process.env.DASHSCOPE_API_KEY;
    const cat = hideUnconfiguredModels(getProviderCatalog("anthropic", "claude-sonnet-5-5", "medium"));
    for (const id of ["anthropic", "gemini", "openai", "qwen", "antigravity", "chatgpt"]) {
      const p = cat.providers.find((item) => item.id === id);
      assert.ok(p);
      assert.equal(p.enabled, false);
      assert.deepEqual(p.models, []);
    }
  } finally {
    Object.assign(process.env, saved);
  }
});

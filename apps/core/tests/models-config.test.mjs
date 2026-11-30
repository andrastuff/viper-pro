import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { getModelsConfigPath, loadModelsConfig, mergeProviderModels, saveRawModelsConfig, saveModelsConfig } from "../src/models/config-store.ts";
import { getProviderCatalog } from "../src/models/catalog.ts";

test("mergeProviderModels merges custom items with base items without duplicate ids", () => {
  const base = [
    { id: "base-1", name: "Base 1", description: "Default base model" },
    { id: "base-2", name: "Base 2", description: "Second base model" },
  ];
  const custom = [
    { id: "custom-1", name: "Custom 1", badge: "Synced", description: "Synced custom model" },
    { id: "base-1", name: "Base 1 Overridden", badge: "Custom", description: "Overridden description" },
  ];
  const merged = mergeProviderModels(base, custom);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].id, "custom-1");
  assert.equal(merged[1].id, "base-1");
  assert.equal(merged[1].name, "Base 1 Overridden");
  assert.equal(merged[2].id, "base-2");
});

test("catalog reflects modern default models", () => {
  const cat = getProviderCatalog("anthropic", "claude-sonnet-5-5", "medium");
  const anthropic = cat.providers.find(p => p.id === "anthropic");
  assert.ok(anthropic);
  assert.ok(anthropic.models.some(m => m.id === "claude-sonnet-5-5"));
  assert.ok(anthropic.models.some(m => m.id === "claude-opus-5-5"));
  assert.ok(anthropic.models.some(m => m.id === "claude-haiku-5-5"));

  const gemini = cat.providers.find(p => p.id === "gemini");
  assert.ok(gemini);
  assert.ok(gemini.models.some(m => m.id === "gemini-3.8-flash"));
  assert.ok(gemini.models.some(m => m.id === "gemini-4-hydrogen"));
  assert.ok(gemini.models.some(m => m.id === "gemini-nano-banana-2.1"));
  assert.ok(gemini.models.some(m => m.id === "gemini-3.1-flash-lite-image"));

  const openai = cat.providers.find(p => p.id === "openai");
  assert.ok(openai);
  assert.ok(openai.models.some(m => m.id === "o1"));
  assert.ok(openai.models.some(m => m.id === "gpt-4o"));
  assert.ok(openai.models.some(m => m.id === "o3-mini"));
});

test("saveRawModelsConfig validates and saves valid json", async () => {
  const { getRawModelsConfig } = await import("../src/models/config-store.ts");
  const original = getRawModelsConfig();
  try {
    const validJson = JSON.stringify({
      providers: {
        gemini: [
          { id: "gemini-custom-test", name: "Gemini Custom", badge: "Test", description: "Test custom" },
        ],
      },
    });
    const saved = await saveRawModelsConfig(validJson);
    assert.equal(saved.providers?.gemini?.[0]?.id, "gemini-custom-test");

    const cat = getProviderCatalog("gemini", "gemini-custom-test", "medium");
    const gemini = cat.providers.find((p) => p.id === "gemini");
    assert.ok(gemini?.models.some((m) => m.id === "gemini-custom-test"));
  } finally {
    await saveRawModelsConfig(original);
  }
});

test("resolveModelContextWindow and resolveModelContextBudget default globally to 1M tokens", async () => {
  const { resolveModelContextWindow, resolveModelContextBudget } = await import("../src/models/context-window.ts");
  assert.equal(resolveModelContextWindow("gemini", "gemini-4-hydrogen"), 1_048_576, "catalog (documented) above the 1M floor");
  assert.equal(resolveModelContextWindow("anthropic", "claude-opus-5-5"), 1_000_000);
  assert.equal(resolveModelContextWindow("chatgpt", "gpt-6.1-terra"), 1_000_000);
  assert.equal(resolveModelContextWindow("qwen", "deepseek-v4.1-flash"), 1_048_576);
  assert.equal(resolveModelContextWindow("gemini", "gemini-nano-banana-2.1"), 1_000_000);

  const geminiDefaultBudget = resolveModelContextBudget("gemini", "gemini-4-hydrogen", {});
  assert.equal(geminiDefaultBudget.windowTokens, 1_000_000);
  assert.equal(geminiDefaultBudget.recentTurns, 6);

  const geminiFullBudget = resolveModelContextBudget("gemini", "gemini-4-hydrogen", { VIPER_CONTEXT_TARGET_TOKENS: "off" });
  assert.equal(geminiFullBudget.windowTokens, 1_048_576, "off = the model's real window");
  assert.equal(geminiFullBudget.recentTurns, 6);

  const qwenMaxBudget = resolveModelContextBudget("qwen", "qwen-max", {});
  assert.equal(qwenMaxBudget.windowTokens, 1_000_000);
  assert.equal(qwenMaxBudget.recentTurns, 6);
});

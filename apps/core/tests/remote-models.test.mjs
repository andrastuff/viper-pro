import assert from "node:assert/strict";
import test from "node:test";
import { fetchRemoteModels } from "../src/models/remote.js";

test("fetchRemoteModels returns null when API key is missing", async () => {
  const env = {};
  const anthropic = await fetchRemoteModels("anthropic", env);
  const gemini = await fetchRemoteModels("gemini", env);
  const openai = await fetchRemoteModels("openai", env);
  const qwen = await fetchRemoteModels("qwen", env);
  const ollama = await fetchRemoteModels("ollama", env);
  assert.equal(anthropic, null);
  assert.equal(gemini, null);
  assert.equal(openai, null);
  assert.equal(qwen, null);
  assert.equal(ollama, null);
});

test("fetchRemoteModels parses Anthropic models response", async () => {
  const env = { ANTHROPIC_API_KEY: "sk-ant-test" };
  const fakeFetcher = async (url, options) => {
    assert.match(url, /api\.anthropic\.com\/v1\/models/);
    assert.equal(options.headers["x-api-key"], "sk-ant-test");
    return {
      ok: true,
      json: async () => ({
        data: [
          { id: "claude-3-7-sonnet-20250219", display_name: "Claude 3.7 Sonnet" },
          { id: "claude-3-5-haiku-20241022", display_name: "Claude 3.5 Haiku" },
        ],
      }),
    };
  };
  const result = await fetchRemoteModels("anthropic", env, fakeFetcher);
  assert.ok(result);
  assert.equal(result.length, 2);
  assert.equal(result[0].id, "claude-3-7-sonnet-20250219");
  assert.equal(result[0].name, "Claude 3.7 Sonnet");
});

test("fetchRemoteModels parses OpenAI models response and filters excluded models", async () => {
  const env = { OPENAI_API_KEY: "sk-test" };
  const fakeFetcher = async (url, options) => {
    assert.match(url, /api\.openai\.com\/v1\/models/);
    assert.equal(options.headers.authorization, "Bearer sk-test");
    return {
      ok: true,
      json: async () => ({
        data: [
          { id: "gpt-4o" },
          { id: "gpt-4o-mini" },
          { id: "text-embedding-3-small" },
          { id: "whisper-1" },
          { id: "o1" },
        ],
      }),
    };
  };
  const result = await fetchRemoteModels("openai", env, fakeFetcher);
  assert.ok(result);
  assert.equal(result.length, 3);
  assert.deepEqual(result.map(m => m.id), ["gpt-4o", "gpt-4o-mini", "o1"]);
});

test("fetchRemoteModels parses Qwen models response", async () => {
  const env = { DASHSCOPE_API_KEY: "sk-dash-test" };
  const fakeFetcher = async (url, options) => {
    assert.match(url, /compatible-mode\/v1\/models/);
    return {
      ok: true,
      json: async () => ({
        data: [
          { id: "qwen-max" },
          { id: "qwen-flash" },
          { id: "qwen-plus" },
        ],
      }),
    };
  };
  const result = await fetchRemoteModels("qwen", env, fakeFetcher);
  assert.ok(result);
  assert.equal(result.length, 3);
  // PREFERRED_QWEN_ORDER ranks qwen-max (8) before qwen-plus (9) before qwen-flash (10).
  assert.deepEqual(result.map(m => m.id), ["qwen-max", "qwen-plus", "qwen-flash"]);
});

test("fetchRemoteModels parses Gemini models response", async () => {
  const env = { GEMINI_API_KEY: "ai-gemini-test" };
  const fakeFetcher = async (url) => {
    return {
      ok: true,
      json: async () => ({
        data: [
          { id: "models/gemini-2.5-flash" },
          { id: "models/gemini-2.5-pro" },
          { id: "models/gemini-3.8-flash-tts" },
          { id: "models/gemini-3.8-live" },
          { id: "models/gemini-nano-banana-2.1" },
          { id: "models/gemini-robotics-er-2-preview" },
          { id: "models/gemini-decision-1" },
          { id: "models/gemini-omni-1.2-flash" },
        ],
      }),
    };
  };
  const result = await fetchRemoteModels("gemini", env, fakeFetcher);
  assert.ok(result);
  assert.equal(result.length, 2);
  assert.deepEqual(result.map(m => m.id), ["gemini-2.5-flash", "gemini-2.5-pro"]);
});

import assert from "node:assert/strict";
import test from "node:test";
import { SecretBox } from "../src/auth/crypto.ts";
import { keySources, keyStatus, loadStoredKeys, selectKeySource, storeKey, verifyKey } from "../src/auth/model-keys.ts";
import { compatibleBaseUrl, QWEN_STANDARD_BASE_URL, QWEN_TOKEN_PLAN_BASE_URL } from "../src/models/providers.ts";
import { curateQwenSyncedModels } from "../src/models/qwen-catalog.ts";

function makeMemoryStore(initial = {}) {
  const settings = new Map(Object.entries(initial));
  return {
    settings,
    async setting(key) { return settings.get(key) ?? null; },
    async saveSetting(key, value) { settings.set(key, value); },
  };
}

test("compatibleBaseUrl routes sk-sp DashScope Token Plan keys automatically", () => {
  assert.equal(compatibleBaseUrl("qwen", { DASHSCOPE_API_KEY: "sk-ws-example" }), QWEN_STANDARD_BASE_URL);
  assert.equal(compatibleBaseUrl("qwen", { DASHSCOPE_API_KEY: "sk-sp-example" }), QWEN_TOKEN_PLAN_BASE_URL);
  assert.equal(
    compatibleBaseUrl("qwen", { DASHSCOPE_API_KEY: "sk-sp-example", DASHSCOPE_BASE_URL: QWEN_STANDARD_BASE_URL }),
    QWEN_TOKEN_PLAN_BASE_URL,
  );
  assert.equal(
    compatibleBaseUrl("qwen", {
      DASHSCOPE_API_KEY: "sk-sp-example",
      DASHSCOPE_TOKEN_PLAN_BASE_URL: "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
    }),
    "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
  );
});

test("verifyKey probes Token Plan endpoint for sk-sp and falls back to an available chat model on 404", async () => {
  const seenUrls = [];
  const sseBody = () => new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n'));
      controller.close();
    },
  });
  const fetcher = async (url, init) => {
    seenUrls.push({ url: String(url), method: init?.method ?? "GET", body: init?.body ? JSON.parse(String(init.body)) : null });
    if (String(url).endsWith("/chat/completions")) {
      const model = JSON.parse(String(init.body)).model;
      if (model === "qwen-plus") return new Response('{"error":{"code":"model_not_found"}}', { status: 404 });
      return new Response(sseBody(), { status: 200 });
    }
    if (String(url).endsWith("/models")) {
      return Response.json({
        data: [
          { id: "wan2.7-image" },
          { id: "decision-model" },
          { id: "qwen3.8-flash" },
          { id: "qwen4-max" },
        ],
      });
    }
    throw new Error(`Unexpected URL ${url}`);
  };

  const res = await verifyKey("qwen", "sk-sp-dummy-key", {}, fetcher, "qwen-plus");
  assert.equal(res.ok, true);
  assert.equal(res.resolvedModel, "qwen3.8-flash");
  assert.equal(seenUrls[0].url, `${QWEN_TOKEN_PLAN_BASE_URL}/models`);
  assert.equal(seenUrls[1].url, `${QWEN_TOKEN_PLAN_BASE_URL}/chat/completions`);
  assert.equal(seenUrls[1].body.model, "qwen3.8-flash");
});

test("curateQwenSyncedModels keeps chat models, filters media/routing models, and drops duplicate snapshots", () => {
  const curated = curateQwenSyncedModels([
    "wan2.7-image",
    "qwen-audio-3.0-tts-plus",
    "qwen-image-3.0-pro",
    "decision-model",
    "auto",
    "qwen3.7-plus-2026-05-26",
    "qwen3.7-plus",
    "qwen3.8-flash",
    "qwen4-max",
    "glm-5.4",
    "deepseek-v4-pro",
  ]);
  const ids = curated.map((m) => m.id);
  assert.deepEqual(ids, ["qwen4-max", "qwen3.8-flash", "qwen3.7-plus", "deepseek-v4-pro", "glm-5.4"]);
});

test("storeKey, selectKeySource, and loadStoredKeys preserve both .env and saved API keys", async () => {
  const box = new SecretBox("e".repeat(64));
  const store = makeMemoryStore();
  const env = { DASHSCOPE_API_KEY: "sk-ws-from-env" };

  assert.equal(keyStatus(env).qwen, "environment");
  await storeKey(store, box, "qwen", "sk-sp-from-ui", env);
  assert.equal(env.DASHSCOPE_API_KEY, "sk-sp-from-ui");
  assert.equal(keyStatus(env).qwen, "saved");
  assert.deepEqual((await keySources(store, box, env)).qwen, { active: "saved", hasEnv: true, hasSaved: true });

  const backToEnv = await selectKeySource(store, box, "qwen", "environment", env);
  assert.equal(backToEnv.ok, true);
  assert.equal(env.DASHSCOPE_API_KEY, "sk-ws-from-env");
  assert.equal(keyStatus(env).qwen, "environment");
  assert.deepEqual((await keySources(store, box, env)).qwen, { active: "environment", hasEnv: true, hasSaved: true });

  const backToSaved = await selectKeySource(store, box, "qwen", "saved", env);
  assert.equal(backToSaved.ok, true);
  assert.equal(env.DASHSCOPE_API_KEY, "sk-sp-from-ui");

  // Simulate process restart with .env loaded again and model.key_source.qwen = "saved" in DB.
  const bootedEnv = { DASHSCOPE_API_KEY: "sk-ws-from-env" };
  await loadStoredKeys(store, box, bootedEnv);
  assert.equal(bootedEnv.DASHSCOPE_API_KEY, "sk-sp-from-ui");
  assert.equal(keyStatus(bootedEnv).qwen, "saved");
  assert.deepEqual((await keySources(store, box, bootedEnv)).qwen, { active: "saved", hasEnv: true, hasSaved: true });
});

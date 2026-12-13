// Model calls that hang or fail transiently (Gemini 3.8 Flash hung 150 s with no status; Hydrogen returned 503) are cut
// off by an idle timeout and retried, but only while nothing was shown to the user yet.
import assert from "node:assert/strict";
import test from "node:test";
import { ResilientModelGateway, resilienceFromEnv } from "../src/models/resilient-gateway.ts";
import { createProModelBinding, parseProModelConfig } from "../src/models/binding.ts";
import { DynamicModelManager } from "../src/models/dynamic.ts";
import { ChatGptPlanGateway } from "../src/models/chatgpt/gateway.ts";
import { sharedRateLimitTracker } from "../src/models/rate-limit-tracker.ts";

const clock = { now: () => Date.now() };
const request = (extra = {}) => ({ modelCallId: "mc_1", model: "gemini-3.8-flash", messages: [], tools: [], maxOutputTokens: 100, ...extra });
const usage = { source: "unavailable", inputTokens: null, outputTokens: null, totalTokens: null };
const ok = { ok: true, decision: { kind: "final", content: [{ type: "text", text: "hi" }] }, usage };
const fail = (code, retryable) => ({ ok: false, error: { code, message: code, retryable }, usage });
const capabilities = { toolCalling: true, streaming: true, structuredOutput: true, contentTypes: ["text"] };

/** A delegate that never answers until its signal aborts, like the hanging Gemini call. */
function hanging(calls) {
  return { capabilities, generate: (_request, options) => {
    calls.push(options);
    return new Promise((resolve) => options.signal.addEventListener("abort", () => resolve(fail("cancelled", false)), { once: true }));
  } };
}

function scripted(results, calls) {
  return { capabilities, generate: async (_request, options) => {
    calls.push(options);
    const next = results.shift();
    return typeof next === "function" ? next(options) : next;
  } };
}

const fast = (extra = {}) => ({ idleTimeoutMs: 40, retries: 0, backoffMs: 1, sleep: async () => {}, ...extra });

test("a call that never answers ends as a retryable timeout instead of hanging", async () => {
  const calls = [];
  const started = Date.now();
  const result = await new ResilientModelGateway(hanging(calls), clock, fast()).generate(request());
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "timeout");
  assert.equal(result.error.retryable, true);
  assert.ok(Date.now() - started < 2000, "cut off by the idle timeout");
  assert.equal(calls.length, 1);
});

test("idle timeout settles even when a provider ignores cancellation", async () => {
  const delegate = { capabilities, generate: () => new Promise(() => {}) };
  const started = Date.now();
  const result = await new ResilientModelGateway(delegate, clock, fast()).generate(request());
  assert.equal(result.error.code, "timeout");
  assert.ok(Date.now() - started < 2000);
});

test("a hanging call is retried, and a later answer is returned", async () => {
  const calls = [];
  let attempt = 0;
  const delegate = { capabilities, generate: (r, options) => (++attempt === 1 ? hanging(calls).generate(r, options) : (calls.push(options), Promise.resolve(ok))) };
  const result = await new ResilientModelGateway(delegate, clock, fast({ retries: 2 })).generate(request());
  assert.equal(result.ok, true);
  assert.equal(calls.length, 2);
});

test("transient provider errors (503, rate limit) are retried with growing backoff", async () => {
  const calls = [];
  const waits = [];
  const gateway = new ResilientModelGateway(scripted([fail("transport", true), fail("rate_limited", true), ok], calls), clock,
    fast({ retries: 2, backoffMs: 100, sleep: async (ms) => { waits.push(ms); } }));
  assert.equal((await gateway.generate(request())).ok, true);
  assert.equal(calls.length, 3);
  assert.equal(waits.length, 2);
  assert.ok(waits[1] > waits[0], "backoff grows");
});

test("a failure after text was streamed is not retried (the user would see the answer twice)", async () => {
  const calls = [];
  const seen = [];
  const streamedThenFailed = async (options) => {
    await options.onEvent({ type: "text_delta", modelCallId: "mc_1", text: "partial" });
    return fail("transport", true);
  };
  const result = await new ResilientModelGateway(scripted([streamedThenFailed, ok], calls), clock, fast({ retries: 3 }))
    .generate(request(), { onEvent: (event) => { seen.push(event.type); } });
  assert.equal(result.ok, false);
  assert.equal(result.error.retryable, false, "streamed failure is marked non-retryable so Engine will not repeat it");
  assert.equal(calls.length, 1);
  assert.deepEqual(seen, ["text_delta"], "events still reach the caller");
});

test("non-retryable failures are returned at once", async () => {
  const calls = [];
  const result = await new ResilientModelGateway(scripted([fail("authentication_required", false), ok], calls), clock, fast({ retries: 3 }))
    .generate(request());
  assert.equal(result.error.code, "authentication_required");
  assert.equal(calls.length, 1);
});

test("a caller cancellation is never turned into a timeout or retried", async () => {
  const calls = [];
  const controller = new AbortController();
  const pending = new ResilientModelGateway(hanging(calls), clock, fast({ idleTimeoutMs: 5000, retries: 3 }))
    .generate(request(), { signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  const result = await pending;
  assert.equal(result.error.code, "cancelled");
  assert.equal(calls.length, 1);
});

test("no retry is started past the run deadline", async () => {
  const calls = [];
  const result = await new ResilientModelGateway(scripted([fail("transport", true), ok], calls), clock, fast({ retries: 3, backoffMs: 10_000 }))
    .generate(request({ deadlineAt: Date.now() + 1000 }));
  assert.equal(result.ok, false);
  assert.equal(calls.length, 1);
});

test("configuration: defaults, explicit values and invalid input", () => {
  assert.deepEqual(pick(resilienceFromEnv({})), { idleTimeoutMs: 120_000, retries: 0 });
  assert.deepEqual(pick(resilienceFromEnv({ VIPER_MODEL_IDLE_TIMEOUT_S: "300", VIPER_MODEL_RETRIES: "2" })), { idleTimeoutMs: 300_000, retries: 2 });
  assert.deepEqual(pick(resilienceFromEnv({ VIPER_MODEL_IDLE_TIMEOUT_S: "abc", VIPER_MODEL_RETRIES: "99" })), { idleTimeoutMs: 120_000, retries: 5 });
  assert.equal(resilienceFromEnv({ VIPER_MODEL_IDLE_TIMEOUT_S: "1" }).idleTimeoutMs, 10_000, "too short is raised to the minimum");
});
const pick = ({ idleTimeoutMs, retries }) => ({ idleTimeoutMs, retries });

test("Gemini, OpenAI-compatible, and Anthropic bindings are all protected by ResilientModelGateway", () => {
  const gemini = createProModelBinding({ provider: "gemini", apiKey: "k", model: "gemini-3.8-flash",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/", maxRetries: 0 }, clock);
  assert.ok(gemini.gateway instanceof ResilientModelGateway);
  const qwen = createProModelBinding({ provider: "openai", apiKey: "k", model: "qwen-plus", maxRetries: 0, compatibility: "qwen" }, clock);
  assert.ok(qwen.gateway instanceof ResilientModelGateway);
  const anthropic = createProModelBinding(parseProModelConfig({
    VIPER_MODEL_PROVIDER: "anthropic",
    ANTHROPIC_API_KEY: "k",
    VIPER_ANTHROPIC_MODEL: "claude-sonnet-5-5",
  }), clock);
  assert.ok(anthropic.gateway instanceof ResilientModelGateway);
});

test("a model that thinks silently before its first event is not cut off; after it, the idle timer applies (review 2026-11-30)", async () => {
  const slowStart = { capabilities, generate: async (_r, options) => {
    await new Promise((resolve) => setTimeout(resolve, 100)); // silent thinking, longer than idleTimeoutMs
    await options.onEvent?.({ type: "text_delta", text: "h" });
    return ok;
  } };
  const calls = [];
  const thinker = new ResilientModelGateway({ ...slowStart, generate: (r, o) => { calls.push(o); return slowStart.generate(r, o); } }, clock,
    fast({ idleTimeoutMs: 40, firstEventTimeoutMs: 500 }));
  assert.equal((await thinker.generate(request())).ok, true);
  assert.equal(calls.length, 1, "no retry, no second bill");

  const stallsAfterFirst = { capabilities, generate: (_r, options) => new Promise((resolve) => {
    void options.onEvent?.({ type: "text_delta", text: "h" });
    options.signal.addEventListener("abort", () => resolve(fail("cancelled", false)), { once: true });
  }) };
  const started = Date.now();
  const stalled = await new ResilientModelGateway(stallsAfterFirst, clock, fast({ idleTimeoutMs: 40, firstEventTimeoutMs: 5000 })).generate(request());
  assert.equal(stalled.error.code, "timeout");
  assert.ok(Date.now() - started < 2000, "the idle timeout, not the first-event timeout, ended it");
  assert.equal(resilienceFromEnv({}).firstEventTimeoutMs, 300_000);
});

test("non-streaming delegates omit onEvent and still get retries and hang cutoff", async () => {
  const seenOptions = [];
  let attempt = 0;
  const replay = { load: async () => null, capture: async (_scope, _conv, value) => value };
  const chatgpt = new ChatGptPlanGateway(async () => "token", replay, async (_url, init) => {
    attempt += 1;
    seenOptions.push(init);
    if (attempt === 1) return new Response("bad gateway", { status: 502 });
    return new Response('data: {"type":"response.completed","response":{"status":"completed","output":[{"type":"message","content":[{"type":"output_text","text":"ok"}]}]}}\n\n');
  });
  const resilient = new ResilientModelGateway(chatgpt, clock, fast({ retries: 2 }));
  const result = await resilient.generate({ scope: { actorId: "a", appId: "app" }, modelCallId: "mc_1", model: "gpt-6.1-terra", messages: [], tools: [] },
    { onEvent: () => {} });
  assert.equal(result.ok, true);
  assert.equal(attempt, 2);
  assert.equal(seenOptions.length, 2);
});

test("non-streaming bridges are limited by the first-event budget, and the timeout message names that budget", async () => {
  // engine.db 2026-11-22..12-05: chatgpt 327 ok calls max 38.3 s, antigravity 1151 ok calls max 57.3 s, 0 above 120 s.
  // A non-streaming call never emits events, so only firstEventTimeoutMs can apply; idleTimeoutMs must not cut it off.
  const nonStreaming = { ...capabilities, streaming: false };
  const calls = [];
  const slow = { capabilities: nonStreaming, generate: async (_r, options) => {
    calls.push(options);
    await new Promise((resolve) => setTimeout(resolve, 100)); // longer than idleTimeoutMs, shorter than firstEventTimeoutMs
    return ok;
  } };
  const answered = await new ResilientModelGateway(slow, clock, fast({ idleTimeoutMs: 40, firstEventTimeoutMs: 500, retries: 2 })).generate(request());
  assert.equal(answered.ok, true);
  assert.equal(calls.length, 1, "no cutoff, no retry, no second bill");
  assert.equal(calls[0].onEvent, undefined);

  const hangs = { capabilities: nonStreaming, generate: (_r, options) => new Promise((resolve) =>
    options.signal.addEventListener("abort", () => resolve(fail("cancelled", false)), { once: true })) };
  const cut = await new ResilientModelGateway(hangs, clock, fast({ idleTimeoutMs: 10_000, firstEventTimeoutMs: 60 })).generate(request());
  assert.equal(cut.error.code, "timeout");
  assert.match(cut.error.message, /no output for 0\.06 s|60 ms|first event/i, "message names the first-event budget that applied, not idleTimeoutMs");
  assert.doesNotMatch(cut.error.message, /10 s/);
});

test("DynamicModelManager protects chatgpt and antigravity bridges with resilience and 429 tracking without hidden retries", async () => {
  const saved = { ...process.env };
  try {
    process.env.VIPER_MODEL_PROVIDER = "chatgpt";
    process.env.VIPER_MODEL_RETRIES = "3";
    const replay = { load: async () => null, capture: async () => null };
    let chatCalls = 0;
    const chat = new ChatGptPlanGateway(async () => "tok", replay, async () => {
      chatCalls += 1;
      return new Response("", { status: 429 });
    });
    const anti = { capabilities: { toolCalling: true, streaming: false, structuredOutput: false, contentTypes: ["text"] },
      generate: async (_req, options) => options?.onEvent ? fail("unsupported", false) : ok };
    const manager = new DynamicModelManager(clock, undefined, anti, chat);
    const chatBinding = manager.resolveRunModel({ provider: "chatgpt", model: "gpt-6.1-terra" });
    assert.ok(chatBinding.gateway instanceof ResilientModelGateway);
    const chatFailed = await chatBinding.gateway.generate(request());
    assert.equal(chatFailed.ok, false);
    assert.equal(chatCalls, 1, "gateway does not retry internally even when VIPER_MODEL_RETRIES is set");
    const antiBinding = manager.resolveRunModel({ provider: "antigravity", model: "gemini-4-hydrogen-sonar" });
    assert.ok(antiBinding.gateway instanceof ResilientModelGateway);
    assert.equal((await antiBinding.gateway.generate(request())).ok, true);
  } finally {
    sharedRateLimitTracker.clear("chatgpt");
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

test("reasoning_delta keeps active thinking streams alive past idle timeout and stays retryable before output", async () => {
  let attempt = 0;
  const thinkingGateway = {
    capabilities,
    generate: async (_req, options) => {
      attempt += 1;
      for (let i = 0; i < 4; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 25));
        await options.onEvent?.({ type: "reasoning_delta", modelCallId: "mc_1" });
      }
      if (attempt === 1) return fail("transport", true);
      await options.onEvent?.({ type: "text_delta", text: "OK" });
      return ok;
    },
  };
  const resilient = new ResilientModelGateway(thinkingGateway, clock, fast({ idleTimeoutMs: 45, firstEventTimeoutMs: 60, retries: 1 }));
  const res = await resilient.generate(request());
  assert.equal(res.ok, true);
  assert.equal(attempt, 2, "reasoning_delta resets idle timer without blocking retry before visible text");
});

test("parseAppConfig uses raised default step limits (70 / 150 / 300)", async () => {
  const { parseAppConfig } = await import("../src/config/env.ts");
  const cfg = parseAppConfig({
    VIPER_CURSOR_SECRET: "a".repeat(64),
    VIPER_MODEL_PROVIDER: "anthropic",
    ANTHROPIC_API_KEY: "test",
  });
  assert.equal(cfg.budgetProfiles.low.maxSteps, 70);
  assert.equal(cfg.budgetProfiles.medium.maxSteps, 150);
  assert.equal(cfg.budgetProfiles.high.maxSteps, 300);
  assert.equal(cfg.limits.maxSteps, 300);
});

test("empty text_delta and empty tool_call_delta keep pre-output failures retryable", async () => {
  let attempt = 0;
  const emptyThenOk = {
    capabilities,
    generate: async (_req, options) => {
      attempt += 1;
      if (attempt === 1) {
        await options.onEvent?.({ type: "text_delta", modelCallId: "mc_1", text: "" });
        await options.onEvent?.({ type: "tool_call_delta", modelCallId: "mc_1", toolCallId: "tc_1", argumentsDelta: "" });
        return fail("transport", true);
      }
      return ok;
    },
  };
  const res = await new ResilientModelGateway(emptyThenOk, clock, fast({ retries: 1 })).generate(request());
  assert.equal(res.ok, true);
  assert.equal(attempt, 2);
});

test("an empty stream cannot defer the first-event timeout", async () => {
  const silent = {
    capabilities,
    generate: async (_req, options) => new Promise(resolve => {
      const interval = setInterval(() => void options.onEvent?.({ type: "text_delta", modelCallId: "mc_1", text: "" }), 5);
      const complete = setTimeout(() => { clearInterval(interval); resolve(ok); }, 150);
      options.signal.addEventListener("abort", () => { clearInterval(interval); clearTimeout(complete); resolve(fail("cancelled", false)); }, { once: true });
    }),
  };
  const result = await new ResilientModelGateway(silent, clock, fast({ firstEventTimeoutMs: 45 })).generate(request());
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "timeout");
  assert.equal(result.error.retryable, true);
});

test("DynamicModelManager.resolveRunModel reuses cached bindings across deliveries until rebindCurrent()", () => {
  const saved = { ...process.env };
  try {
    process.env.VIPER_MODEL_PROVIDER = "anthropic";
    process.env.ANTHROPIC_API_KEY = "test-key";
    process.env.VIPER_ANTHROPIC_MODEL = "claude-sonnet-5-5";
    const manager = new DynamicModelManager(clock);
    const active1 = manager.resolveRunModel({ provider: "anthropic", model: "claude-sonnet-5-5" });
    const active2 = manager.resolveRunModel({ provider: "anthropic", model: "claude-sonnet-5-5" });
    assert.equal(active1, active2, "active pinned model preserves exact binding and replay cache");
    const pinned1 = manager.resolveRunModel({ provider: "anthropic", model: "claude-opus-5-5" });
    const pinned2 = manager.resolveRunModel({ provider: "anthropic", model: "claude-opus-5-5" });
    assert.equal(pinned1, pinned2, "non-active pinned model is cached across resume deliveries");
    manager.rebindCurrent();
    assert.notEqual(manager.resolveRunModel({ provider: "anthropic", model: "claude-opus-5-5" }), pinned1, "rebindCurrent clears stale caches");
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});

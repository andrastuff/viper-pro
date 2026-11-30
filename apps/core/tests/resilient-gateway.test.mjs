// Model calls that hang or fail transiently (Gemini 3.8 Flash hung 150 s with no status; Hydrogen returned 503) are cut
// off by an idle timeout and retried, but only while nothing was shown to the user yet.
import assert from "node:assert/strict";
import test from "node:test";
import { ResilientModelGateway, resilienceFromEnv } from "../src/models/resilient-gateway.ts";
import { createProModelBinding } from "../src/models/binding.ts";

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
  assert.deepEqual(pick(resilienceFromEnv({})), { idleTimeoutMs: 120_000, retries: 2 });
  assert.deepEqual(pick(resilienceFromEnv({ VIPER_MODEL_IDLE_TIMEOUT_S: "300", VIPER_MODEL_RETRIES: "0" })), { idleTimeoutMs: 300_000, retries: 0 });
  assert.deepEqual(pick(resilienceFromEnv({ VIPER_MODEL_IDLE_TIMEOUT_S: "abc", VIPER_MODEL_RETRIES: "99" })), { idleTimeoutMs: 120_000, retries: 5 });
  assert.equal(resilienceFromEnv({ VIPER_MODEL_IDLE_TIMEOUT_S: "1" }).idleTimeoutMs, 10_000, "too short is raised to the minimum");
});
const pick = ({ idleTimeoutMs, retries }) => ({ idleTimeoutMs, retries });

test("Gemini and OpenAI-compatible bindings are protected; Anthropic keeps the engine's own handling", () => {
  const gemini = createProModelBinding({ provider: "gemini", apiKey: "k", model: "gemini-3.8-flash",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai/", maxRetries: 0 }, clock);
  assert.ok(gemini.gateway instanceof ResilientModelGateway);
  const qwen = createProModelBinding({ provider: "openai", apiKey: "k", model: "qwen-plus", maxRetries: 0, compatibility: "qwen" }, clock);
  assert.ok(qwen.gateway instanceof ResilientModelGateway);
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

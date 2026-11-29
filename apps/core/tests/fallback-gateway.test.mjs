import assert from "node:assert/strict";
import test from "node:test";
import { FallbackModelGateway } from "../src/models/fallback-gateway.ts";
import { sharedRateLimitTracker } from "../src/models/rate-limit-tracker.ts";

const P = "fbtest-primary", F1 = "fbtest-one", F2 = "fbtest-two";
const limited = (message = "429 quota") => ({ ok: false, error: { code: "rate_limited", message } });
const final = (...blocks) => ({ ok: true, decision: { kind: "final", content: blocks } });
const text = (value) => ({ type: "text", text: value });
const gw = (results) => { const calls = []; return { calls, capabilities: { tools: true }, generate: async (req, opts) => { calls.push(req.model); const r = results[req.model]; return typeof r === "function" ? r(opts) : r; } }; };
const target = (provider, model, results) => ({ provider, model, gateway: gw({ [model]: results }) });
const reset = () => { for (const [p, m] of [[P, "m"], [F1, "a"], [F1, "b"], [F2, "c"], [F2, "d"]]) sharedRateLimitTracker.clear(p, m); };
const req = (model = "m") => ({ model, messages: [] });

test("fallback: successful or non-rate-limit results of the primary are returned untouched", async () => {
  reset();
  const ok = final(text("hi")); const boom = { ok: false, error: { code: "provider_error", message: "x" } };
  const fb = [target(F1, "a", final(text("fallback")))];
  assert.equal(await new FallbackModelGateway(P, gw({ m: ok }), fb).generate(req()), ok);
  assert.equal(await new FallbackModelGateway(P, gw({ m: boom }), fb).generate(req()), boom);
  assert.equal(await new FallbackModelGateway(P, gw({ m: limited() }), []).generate(req()).then((r) => r.error.code), "rate_limited", "no fallbacks configured");
  assert.deepEqual(new FallbackModelGateway(P, gw({}), []).capabilities, { tools: true }, "capabilities are the primary's");
});

test("fallback: after a 429 the next model answers, with a one-time marker on the first text block", async () => {
  reset();
  const primary = gw({ m: limited("resets in 2m") });
  const fb = [target(F1, "a", final({ type: "image" }, text("jawaban"), text("kedua")))];
  const out = await new FallbackModelGateway(P, primary, fb).generate(req());
  assert.equal(out.ok, true);
  assert.deepEqual(out.decision.content, [{ type: "image" }, { type: "text", text: `<!--viper:fallback:${F1}:a-->\njawaban` }, text("kedua")]);
  assert.equal(sharedRateLimitTracker.getModelLimit(P, "m")?.limited, true, "the primary's cooldown is recorded");
  assert.deepEqual(fb[0].gateway.calls, ["a"]);
  reset();
});

test("fallback: no marker when it is already there, when there is no text, or when the answer is not final", async () => {
  reset();
  const run = async (answer) => new FallbackModelGateway(P, gw({ m: limited() }), [target(F1, "a", answer)]).generate(req());
  const marked = final(text("<!--viper:fallback:x:y-->\nsudah"));
  assert.equal(await run(marked), marked);
  reset();
  const noText = final({ type: "image" }, text(""));
  assert.equal(await run(noText), noText);
  reset();
  const tools = { ok: true, decision: { kind: "tool_calls", content: [text("pakai tool")], toolCalls: [] } };
  assert.equal(await run(tools), tools);
  reset();
});

test("fallback: a model that is cooling down is skipped, a 429 from a fallback is recorded, and all-failed returns the first error", async () => {
  reset();
  sharedRateLimitTracker.record({ provider: F1, model: "a", message: "resets in 5m" });
  const a = target(F1, "a", final(text("skipped"))), b = target(F1, "b", limited("resets in 1m")), c = target(F2, "c", { ok: false, error: { code: "provider_error", message: "down" } });
  const first = limited("first error");
  const out = await new FallbackModelGateway(P, gw({ m: first }), [a, b, c]).generate(req());
  assert.equal(out, first, "the primary's rate limit is what the caller sees");
  assert.deepEqual(a.gateway.calls, [], "cooling-down model not called");
  assert.deepEqual([b.gateway.calls, c.gateway.calls], [["b"], ["c"]]);
  assert.equal(sharedRateLimitTracker.getModelLimit(F1, "b")?.limited, true, "fallback's own 429 recorded");
  assert.equal(sharedRateLimitTracker.getModelLimit(F2, "c")?.limited ?? false, false, "other errors are not cooldowns");
  reset();
});

test("fallback: a successful fallback clears its cooldown; no fallback once output streamed; abort stops trying", async () => {
  reset();
  const ok = target(F2, "d", final(text("ok")));
  await new FallbackModelGateway(P, gw({ m: limited() }), [ok]).generate(req());
  assert.equal(sharedRateLimitTracker.getModelLimit(F2, "d")?.limited ?? false, false);
  reset();

  const streamedFirst = limited("late 429"); const never = target(F1, "a", final(text("no")));
  const primary = gw({ m: async (opts) => { await opts.onEvent({ type: "text_delta" }); return streamedFirst; } });
  const events = [];
  assert.equal(await new FallbackModelGateway(P, primary, [never]).generate(req(), { onEvent: async (e) => { events.push(e.type); } }), streamedFirst);
  assert.deepEqual([never.gateway.calls, events], [[], ["text_delta"]]);

  const usageOnly = gw({ m: async (opts) => { await opts.onEvent({ type: "usage" }); return limited(); } });
  const fallbackRuns = target(F1, "a", final(text("after usage")));
  const out = await new FallbackModelGateway(P, usageOnly, [fallbackRuns]).generate(req(), { onEvent: async () => {} });
  assert.equal(out.ok, true, "a usage event alone does not count as streamed output");
  reset();

  const controller = new AbortController(); controller.abort();
  const first = limited(); const skipped = target(F1, "a", final(text("no")));
  assert.equal(await new FallbackModelGateway(P, gw({ m: first }), [skipped]).generate(req(), { signal: controller.signal }), first);
  assert.deepEqual(skipped.gateway.calls, []);
  reset();
});

import assert from "node:assert/strict";
import test from "node:test";
import { EventLoopMeter, ProjectionTimer, SyncSections, estimateRatio } from "../src/runtime/context-telemetry.ts";
import { wrapSmartModel } from "../src/runtime/smart-gateway.ts";

test("projection timer counts every run for one model call and clears on take", () => {
  let clock = 0;
  const timer = new ProjectionTimer(() => clock);
  assert.equal(timer.time("a", () => { clock += 4; return "x"; }), "x");
  timer.time("a", () => { clock += 10; });
  timer.time("b", () => { clock += 1; });
  assert.deepEqual(timer.take("a"), { calls: 2, totalMs: 14, maxMs: 10 });
  assert.equal(timer.take("a"), undefined);
  assert.deepEqual(timer.take("b"), { calls: 1, totalMs: 1, maxMs: 1 });
});

test("projection timer records a failing projection and rethrows it", () => {
  let clock = 0;
  const timer = new ProjectionTimer(() => clock);
  assert.throws(() => timer.time("a", () => { clock += 3; throw new Error("boom"); }), /boom/);
  assert.deepEqual(timer.take("a"), { calls: 1, totalMs: 3, maxMs: 3 });
});

test("projection timer stays bounded", () => {
  const timer = new ProjectionTimer(() => 0);
  for (let i = 0; i < 1000; i++) timer.time(`k${i}`, () => undefined);
  assert.equal(timer.take("k0"), undefined);
  assert.ok(timer.take("k999"));
});

test("sync sections accumulate per name, rethrow, and drain once", () => {
  let clock = 0;
  const sections = new SyncSections(() => clock);
  assert.equal(sections.drain(), undefined);
  sections.measure("prefix", () => { clock += 7; });
  sections.measure("prefix", () => { clock += 3; });
  assert.throws(() => sections.measure("estimate", () => { clock += 2; throw new Error("boom"); }), /boom/);
  assert.deepEqual(sections.drain(), { prefix: { calls: 2, ms: 10, maxMs: 7 }, estimate: { calls: 1, ms: 2, maxMs: 2 } });
  assert.equal(sections.drain(), undefined);
});

test("estimate ratio is null unless both numbers are usable", () => {
  assert.equal(estimateRatio(100_000, 170_000), 1.7);
  assert.equal(estimateRatio(undefined, 170_000), null);
  assert.equal(estimateRatio(0, 10), null);
  assert.equal(estimateRatio(100, null), null);
  assert.equal(estimateRatio(100, 0), null);
  assert.equal(estimateRatio(Number.NaN, 5), null);
});

test("event loop meter starts silent, then reports blocking and resets", async () => {
  const meter = new EventLoopMeter();
  assert.equal(meter.snapshot(), undefined);
  await new Promise(resolve => setTimeout(resolve, 50)); // let the sampler settle into its cycle
  meter.snapshot(); // discard the warm-up window
  const until = Date.now() + 120;
  while (Date.now() < until) { /* block the loop */ }
  await new Promise(resolve => setTimeout(resolve, 50));
  const stats = meter.snapshot();
  assert.ok(stats !== undefined && stats.maxMs >= 60, `max was ${stats?.maxMs}`);
  assert.ok(stats.p50Ms <= stats.p99Ms && stats.p99Ms <= stats.maxMs + 1);
  assert.ok(stats.slowTicks >= 1, `slowTicks was ${stats.slowTicks}`);
  assert.ok(Number.isFinite(stats.gcMs) && stats.gcMs >= 0 && stats.gcMaxMs >= 0);
});

test("the smart gateway logs projection timing and the estimate ratio without content", async () => {
  const lines = [];
  const original = console.log;
  console.log = line => { lines.push(String(line)); };
  try {
    const model = "fixture-telemetry";
    const big = [{ type: "text", text: "alpha ".repeat(30000) }];
    const messages = [{ id: "u", role: "user", content: [{ type: "text", text: "Secret goal." }] },
      { id: "a", role: "assistant", content: [], toolCalls: [{ id: "c", name: "os__os_file_read", arguments: { path: "r.txt" } }] },
      { id: "t", role: "tool", toolCallId: "c", outcome: "success", content: big }];
    const request = { model, conversationId: "fixture-telemetry", runId: "fixture-telemetry-run", modelCallId: "telemetry-call",
      scope: { actorId: "a", appId: "b" }, tools: [], messages };
    const binding = wrapSmartModel({ provider: "anthropic", model, gateway: {
      projectObservations: undefined,
      generate: async () => ({ ok: true, decision: { kind: "final", content: [] }, usage: { source: "provider", inputTokens: 90_000, outputTokens: 5 } }),
    } });
    const projected = binding.gateway.projectObservations(messages, request);
    assert.ok(Array.isArray(projected));
    await binding.gateway.generate({ ...request, messages: projected });
    const events = lines.map(line => { try { return JSON.parse(line); } catch { return undefined; } }).filter(Boolean);
    const composition = events.find(e => e.event === "viper_context_composition");
    assert.ok(composition, "composition event missing");
    assert.equal(composition.projection.calls, 1);
    assert.ok(composition.projection.totalMs >= 0);
    assert.ok("eventLoop" in composition);
    assert.ok(composition.syncMs?.prefixProbe?.calls === 1 && composition.syncMs?.composition?.calls === 1, JSON.stringify(composition.syncMs));
    const estimate = events.find(e => e.event === "viper_context_estimate");
    assert.ok(estimate, "estimate event missing");
    assert.equal(estimate.actualInputTokens, 90_000);
    assert.equal(estimate.ratio, Math.round((90_000 / estimate.estimatedInputTokens) * 1000) / 1000);
    assert.doesNotMatch(lines.join("\n"), /Secret goal|alpha alpha/);
  } finally { console.log = original; }
});

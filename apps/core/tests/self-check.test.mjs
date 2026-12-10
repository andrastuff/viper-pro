import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SelfCheckGate } from "../src/runtime/self-check/gate.ts";
import { AnomalyLedger } from "../src/runtime/self-check/ledger.ts";
import { applySmartContext } from "../src/runtime/smart-context.ts";

const scope = { actorId: "owner", appId: "viper", tenantId: undefined };
const ownerKey = JSON.stringify(["owner", "viper", ""]);
const prompt = (id) => ({ id, role: "user", content: [{ type: "text", text: "kerjakan" }] });
function step(i, name, args, text, outcome = "success") {
  return [
    { id: `a${i}`, role: "assistant", content: [], toolCalls: [{ id: `c${i}`, name, arguments: args }] },
    { id: `t${i}`, role: "tool", toolCallId: `c${i}`, outcome, content: [{ type: "text", text }] },
  ];
}
/** What the gateway does: analyze the history, let the gate look at it. */
function call(gate, runId, messages, tools) {
  const { analysis } = applySmartContext(messages);
  gate.beforeCall({ runId, scope, tools }, messages, analysis.steps);
}
const ok = (input, read, write) => ({ ok: true, usage: { inputTokens: input, cacheReadTokens: read, cacheWriteTokens: write } });
const kinds = (gate) => gate.ledger.list(ownerKey).map((a) => `${a.runId}:${a.kind}`);

test("record-only: anomalies of run 1 and run 2 are recorded, nothing is added to any request (0 tokens)", () => {
  const gate = new SelfCheckGate(new AnomalyLedger(), true);
  assert.equal(gate.beforeCall.length, 3, "beforeCall takes no outbound messages: it cannot change a request");
  let run1 = [prompt("p1")];
  for (let i = 0; i < 4; i++) run1 = [...run1, ...step(i, "os_shell_exec", { command: `x${i}` }, `CommandNotFoundException ${i}`, "error")];
  assert.equal(call(gate, "run-1", run1), undefined);
  const run2 = [...run1, prompt("p2"), ...step(20, "os_file_read", { path: "a.ts" }, "x")];
  call(gate, "run-2", run2);
  gate.afterCall({ runId: "run-2", scope }, ok(130_000, 125_000, 2_000));
  gate.afterCall({ runId: "run-2", scope }, ok(133_000, 14_000, 119_000));
  assert.deepEqual(kinds(gate), ["run-1:tool_error", "run-2:token_leak"], "run 2 does not re-record run 1's failures");
  assert.equal("runContextNotice" in gate, false, "no next-run prompt notice exists any more");
});

test("model errors, run token burn and read loops are detected; healthy calls and the first call of a run are not", () => {
  const gate = new SelfCheckGate(new AnomalyLedger(), true);
  gate.afterCall({ runId: "r", scope }, ok(100_000, 0, 100_000)); // first call: a cache write is normal
  gate.afterCall({ runId: "r", scope }, ok(101_000, 99_000, 2_000));
  assert.equal(gate.ledger.list(ownerKey).length, 0);
  gate.afterCall({ runId: "r", scope }, { ok: false, error: { code: "authentication_required" } });
  // 40 well-cached calls (95% hit, 4.4M raw input) are a healthy long run, not a leak.
  for (let i = 0; i < 40; i++) gate.afterCall({ runId: "r", scope }, ok(110_000, 105_000, 1_000));
  assert.equal(gate.ledger.list(ownerKey).filter((a) => a.kind === "token_leak").length, 0, "cached long run is not a burn");
  // Uncached context is: 10 x 110k effective pushes the run over 1M.
  for (let i = 0; i < 10; i++) gate.afterCall({ runId: "r", scope }, ok(110_000, 0, 0));
  let loop = [prompt("p")];
  for (let i = 0; i < 6; i++) loop = [...loop, ...step(i, "os_file_read", { path: "src/store.ts", startLine: i }, "x")];
  call(gate, "r", loop);
  assert.deepEqual(gate.ledger.list(ownerKey).map((a) => `${a.kind}/${a.severity}`).sort(), ["loop/warn", "model_error/critical", "token_leak/warn"]);
});

test("sequential non-overlapping file reads do not record a loop anomaly", () => {
  const gate = new SelfCheckGate(new AnomalyLedger(), true);
  let paged = [prompt("p")];
  for (let i = 0; i < 8; i++) {
    const startLine = i * 100 + 1;
    const endLine = startLine + 99;
    paged = [...paged, ...step(i, "os_file_read", { path: "big.log", startLine, endLine }, JSON.stringify({ path: "big.log", startLine, endLine, content: "ok" }))];
  }
  call(gate, "paged-ok", paged);
  assert.equal(gate.ledger.list(ownerKey).length, 0);
});

test("failing tests and checks are results of the work, not anomalies", () => {
  const gate = new SelfCheckGate(new AnomalyLedger(), true);
  let work = [prompt("p")];
  for (let i = 0; i < 5; i++) work = [...work, ...step(i, "os_shell_exec", { command: "npm test" }, "1 failing", "error")];
  work = [...work, ...step(9, "os_project_check", {}, "2 errors", "error")];
  call(gate, "tdd", work);
  assert.equal(gate.ledger.list(ownerKey).length, 0);
});

test("a cache rewrite right after the tool list changed (tool discovery) is not an anomaly; one without a tool change is", () => {
  const gate = new SelfCheckGate(new AnomalyLedger(), true);
  const history = [prompt("p"), ...step(1, "os_file_read", { path: "a" }, "x")];
  const tools = (...names) => names.map((name) => ({ name }));
  const at = (toolList, read, write) => { call(gate, "disc", history, toolList); gate.afterCall({ runId: "disc", scope, tools: toolList }, ok(read + write, read, write)); };
  at(tools("a"), 0, 130_000);
  at(tools("a", "os__elevenlabs_synthesize"), 0, 150_000);
  assert.equal(gate.ledger.list(ownerKey).length, 0, "discovery rewrite is expected");
  at(tools("a", "os__elevenlabs_synthesize"), 0, 150_000);
  assert.deepEqual(gate.ledger.list(ownerKey).map((a) => a.kind), ["token_leak"], "same tools, full rewrite: reported");
});

test("ledger persists to disk, survives a restart, is bounded; VIPER_SELF_CHECK=off disables everything", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfcheck-"));
  try {
    const file = path.join(dir, "state", "anomalies.json");
    const ledger = new AnomalyLedger(file);
    for (let i = 0; i < 310; i++) ledger.record({ scopeKey: "k", runId: `r${i}`, kind: "loop", key: "loop:a", severity: "warn", summary: `s${i}` });
    await ledger.flush();
    const reloaded = new AnomalyLedger(file);
    assert.equal(reloaded.list("k").length, 300);
    assert.equal(reloaded.list("k").at(-1).summary, "s309");
    const off = new SelfCheckGate(new AnomalyLedger(), false);
    off.afterCall({ runId: "r", scope }, { ok: false, error: { code: "authentication_required" } });
    assert.equal(off.ledger.list(ownerKey).length, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("audit API: account-scoped list, resolve one / all", async () => {
  const { default: Fastify } = await import("fastify");
  const { registerSelfCheckRoutes } = await import("../src/runtime/self-check/routes.ts");
  const { sharedSelfCheck } = await import("../src/runtime/self-check/gate.ts");
  const ledger = sharedSelfCheck().ledger;
  const key = (actor) => JSON.stringify([actor, "viper", ""]);
  const a = ledger.record({ scopeKey: key("owner"), runId: "api-1", kind: "loop", key: "loop:x", severity: "warn", summary: "loop x" });
  ledger.record({ scopeKey: key("owner"), runId: "api-2", kind: "tool_error", key: "tool_error:y", severity: "warn", summary: "tool y" });
  ledger.record({ scopeKey: key("other"), runId: "api-3", kind: "loop", key: "loop:z", severity: "warn", summary: "other z" });
  const app = Fastify();
  registerSelfCheckRoutes(app, { authenticate: async (token) => (token === "owner" || token === "other" ? { actorId: token, appId: "viper" } : undefined) });
  const get = (token) => app.inject({ method: "GET", url: "/api/pro/self-check", headers: token ? { authorization: `Bearer ${token}` } : {} });
  assert.equal((await get()).statusCode, 401);
  const list = (await get("owner")).json();
  assert.deepEqual(list.anomalies.map((x) => x.summary), ["tool y", "loop x"], "own anomalies only, newest first");
  assert.equal(list.open, 2);
  assert.ok(!("scopeKey" in list.anomalies[0]), "internal account key is not exposed");
  const one = await app.inject({ method: "POST", url: `/api/pro/self-check/${a.id}/resolve`, headers: { authorization: "Bearer owner" } });
  assert.deepEqual(one.json(), { resolved: 1 });
  assert.equal(ledger.list(key("owner")).find((x) => x.id === a.id).resolvedBy, "owner");
  assert.equal((await app.inject({ method: "POST", url: `/api/pro/self-check/${a.id}/resolve`, headers: { authorization: "Bearer other" } })).statusCode, 404, "cannot touch another account");
  const all = await app.inject({ method: "POST", url: "/api/pro/self-check/resolve-all", headers: { authorization: "Bearer owner" } });
  assert.deepEqual(all.json(), { resolved: 1 });
  assert.equal((await get("owner")).json().open, 0);
  await app.close();
});

test("Viper audits itself: self_check_list shows open anomalies, self_check_resolve records verdict/finding/fix as resolvedBy viper", async () => {
  const { registerSelfCheckTools } = await import("../src/runtime/self-check/tools.ts");
  const { sharedSelfCheck } = await import("../src/runtime/self-check/gate.ts");
  const tools = new Map();
  registerSelfCheckTools({ registerTool: (name, meta, handler) => tools.set(name, { meta, handler }) }, { actorId: "auditor", appId: "viper" });
  assert.equal(tools.get("self_check_list").meta.annotations.readOnlyHint, true);
  const key = JSON.stringify(["auditor", "viper", ""]);
  const item = sharedSelfCheck().ledger.record({ scopeKey: key, runId: "audit-1", kind: "tool_error", key: "tool_error:x", severity: "warn", summary: "4 gagal" });
  const listed = await tools.get("self_check_list").handler({ includeResolved: false, limit: 20 });
  assert.deepEqual(listed.structuredContent.anomalies.map((a) => a.id), [item.id]);
  const resolved = await tools.get("self_check_resolve").handler({ id: item.id, verdict: "expected", finding: "Kegagalan disengaja oleh pengguna untuk menguji self-check." });
  assert.equal(resolved.structuredContent.resolvedBy, "viper");
  const stored = sharedSelfCheck().ledger.list(key)[0];
  assert.equal(stored.resolvedBy, "viper");
  assert.equal(stored.audit.verdict, "expected");
  assert.equal((await tools.get("self_check_resolve").handler({ id: item.id, verdict: "expected", finding: "lagi, sudah ditutup" })).isError, true);
  const none = new Map();
  registerSelfCheckTools({ registerTool: (name, meta, handler) => none.set(name, handler) }, undefined);
  assert.equal((await none.get("self_check_list")({ includeResolved: false, limit: 5 })).isError, true, "no scope, no data");
});

test("ledger merges external disk resolutions/records without clobbering and tags appVersion from CHANGELOG.md", async () => {
  const { default: Fastify } = await import("fastify");
  const { registerSelfCheckRoutes } = await import("../src/runtime/self-check/routes.ts");
  const { configureSelfCheck, resolveSelfCheckVersion, sharedSelfCheck } = await import("../src/runtime/self-check/gate.ts");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "selfcheck-merge-"));
  try {
    fs.writeFileSync(path.join(dir, "CHANGELOG.md"), "# Changelog\n\n## [1.0.1] - 2026-12-04 (Stable)\n");
    assert.equal(resolveSelfCheckVersion(dir), "1.0.1");

    const file = path.join(dir, ".viper", "state", "anomalies.json");
    const ledgerA = new AnomalyLedger(file, "1.0.1");
    const first = ledgerA.record({ scopeKey: ownerKey, runId: "merge-1", kind: "token_leak", key: "cache_rewrite", severity: "warn", summary: "first" });
    await ledgerA.flush();
    assert.equal(first.appVersion, "1.0.1");

    // External writer resolves `first` on disk while ledgerA keeps running in memory.
    const ledgerB = new AnomalyLedger(file, "1.0.1");
    assert.equal(ledgerB.resolve(ownerKey, first.id, "viper", { verdict: "viper_bug", finding: "Verified externally." }), 1);
    const second = ledgerB.record({ scopeKey: ownerKey, runId: "merge-2", kind: "loop", key: "loop:a", severity: "warn", summary: "external" });
    await ledgerB.flush();

    // Another mutation on ledgerA must merge external resolution + external record, never erase them.
    ledgerA.record({ scopeKey: ownerKey, runId: "merge-3", kind: "model_error", key: "model_error:transport", severity: "warn", summary: "third" });
    await ledgerA.flush();

    const reloaded = new AnomalyLedger(file, "1.0.1").list(ownerKey);
    assert.equal(reloaded.length, 3);
    const reloadedFirst = reloaded.find((x) => x.id === first.id);
    assert.equal(reloadedFirst.resolvedBy, "viper");
    assert.equal(reloadedFirst.audit.verdict, "viper_bug");
    assert.ok(reloaded.some((x) => x.id === second.id));

    configureSelfCheck(dir);
    assert.equal(sharedSelfCheck().ledger.appVersion, "1.0.1");
    const app = Fastify();
    registerSelfCheckRoutes(app, { authenticate: async () => ({ actorId: "owner", appId: "viper" }) });
    const res = await app.inject({ method: "GET", url: "/api/pro/self-check", headers: { authorization: "Bearer owner" } });
    assert.equal(res.json().currentVersion, "1.0.1");
    await app.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("context compaction (input shrinks sharply, prefix rewritten) is an expected cache rewrite, but a rewrite while context grows is still reported", () => {
  const gate = new SelfCheckGate(new AnomalyLedger(), true);
  gate.afterCall({ runId: "compact-run", scope }, ok(140_000, 0, 140_000));
  gate.afterCall({ runId: "compact-run", scope }, ok(222_000, 215_000, 5_000), { gapExceedsTtl: false, prefixChange: "append" });
  // Compaction: 222k -> 123k, 101k written again with prefixChange "rewritten" (measured in run-f71ea2d9, 2026-12-10).
  gate.afterCall({ runId: "compact-run", scope }, ok(123_000, 22_000, 101_000), { gapExceedsTtl: false, prefixChange: "rewritten" });
  assert.equal(gate.ledger.list(ownerKey).filter((a) => a.runId === "compact-run").length, 0);

  // Same rewrite while the context did NOT shrink is a real leak.
  gate.afterCall({ runId: "leak-run", scope }, ok(100_000, 90_000, 5_000));
  gate.afterCall({ runId: "leak-run", scope }, ok(105_000, 5_000, 100_000), { gapExceedsTtl: false, prefixChange: "rewritten" });
  assert.deepEqual(gate.ledger.list(ownerKey).filter((a) => a.runId === "leak-run").map((a) => a.key), ["cache_rewrite"]);
});

test("user cancellations and natural Anthropic cache TTL expiry (append-only) do not trigger false-alarm anomalies", () => {
  const gate = new SelfCheckGate(new AnomalyLedger(), true);
  gate.afterCall({ runId: "ttl-run", scope }, ok(140_000, 0, 140_000));
  gate.afterCall({ runId: "ttl-run", scope }, ok(145_000, 19_000, 120_000), { gapExceedsTtl: true, prefixChange: "append" });
  gate.afterCall({ runId: "cancel-run", scope }, { ok: false, error: { code: "cancelled" } });
  gate.afterCall({ runId: "cancel-run", scope }, { ok: false, error: { code: "aborted" } });
  assert.equal(gate.ledger.list(ownerKey).length, 0);

  // Even if TTL expired, a replaced/rewritten prefix MUST still report cache_rewrite
  gate.afterCall({ runId: "ttl-run", scope }, ok(150_000, 19_000, 125_000), { gapExceedsTtl: true, prefixChange: "replaced" });
  assert.deepEqual(gate.ledger.list(ownerKey).map((a) => `${a.runId}:${a.key}`), ["ttl-run:cache_rewrite"]);
});

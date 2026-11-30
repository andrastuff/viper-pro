import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SelfCheckGate } from "../src/runtime/self-check/gate.ts";
import { AnomalyLedger } from "../src/runtime/self-check/ledger.ts";
import { applySmartContext } from "../src/runtime/smart-context.ts";

const scope = { actorId: "owner", appId: "viper", tenantId: undefined };
const prompt = (id) => ({ id, role: "user", content: [{ type: "text", text: "kerjakan" }] });
function step(i, name, args, text, outcome = "success") {
  return [
    { id: `a${i}`, role: "assistant", content: [], toolCalls: [{ id: `c${i}`, name, arguments: args }] },
    { id: `t${i}`, role: "tool", toolCallId: `c${i}`, outcome, content: [{ type: "text", text }] },
  ];
}
/** What the gateway does: analyze, then let the gate add its notes. */
function call(gate, runId, messages) {
  const { analysis, messages: smart } = applySmartContext(messages, { observationMasking: false });
  return gate.beforeCall({ runId, scope }, messages, analysis.steps, smart);
}
const ok = (input, read, write) => ({ ok: true, usage: { inputTokens: input, cacheReadTokens: read, cacheWriteTokens: write } });
const texts = (messages) => messages.flatMap((m) => m.content.map((b) => b.text ?? "")).join("\n");

test("run 1 tool errors, run 2 token leak, run 3 is told about both (once); in-run notes are stable for the prompt cache", () => {
  const gate = new SelfCheckGate(new AnomalyLedger(), true);
  // run 1: four failing shell commands
  let run1 = [prompt("p1")];
  for (let i = 0; i < 4; i++) run1 = [...run1, ...step(i, "os_shell_exec", { command: `x${i}` }, `Command failed: exit 1 (${i})`, "error")];
  const first = call(gate, "run-1", run1);
  assert.match(texts(first), /\[SELF-CHECK\][\s\S]*4 dari 10 langkah terakhir gagal \(os_shell_exec\)/);
  const again = call(gate, "run-1", [...run1, ...step(9, "os_shell_exec", { command: "ok" }, "ok")]);
  assert.deepEqual(again.slice(0, first.length), first, "the note stays on the same message, byte-identical: cache-safe");
  assert.equal(texts(again).match(/\[SELF-CHECK\]/g).length, 1, "recorded once per run");
  // run 2: a mid-run cache rewrite of 120k tokens
  const run2 = [...run1, prompt("p2"), ...step(20, "os_file_read", { path: "a.ts" }, "x")];
  call(gate, "run-2", run2);
  gate.afterCall({ runId: "run-2", scope }, ok(130_000, 125_000, 2_000));
  gate.afterCall({ runId: "run-2", scope }, ok(133_000, 14_000, 119_000));
  assert.doesNotMatch(texts(call(gate, "run-2", run2)), /4 dari 10/, "run 2 does not re-report run 1's failures");
  // run 3: hears about both, the next run hears nothing more
  const notice = gate.runContextNotice(scope);
  assert.match(notice, /Run sebelumnya mencatat ketidakwajaran/);
  assert.match(notice, /tool_error: 4 dari 10/);
  assert.match(notice, /token_leak: Cache prompt ditulis ulang 119 ribu/);
  assert.match(notice, /hanya dengan persetujuan pengguna/);
  assert.equal(gate.runContextNotice(scope), undefined, "shown once");
  assert.equal(gate.runContextNotice({ actorId: "other", appId: "viper" }), undefined, "per account");
});

test("model errors, run token burn and read loops are detected; healthy calls and the first call of a run are not", () => {
  const gate = new SelfCheckGate(new AnomalyLedger(), true);
  gate.afterCall({ runId: "r", scope }, ok(100_000, 0, 100_000)); // first call: a cache write is normal
  gate.afterCall({ runId: "r", scope }, ok(101_000, 99_000, 2_000));
  assert.equal(gate.ledger.list(JSON.stringify(["owner", "viper", ""])).length, 0);
  gate.afterCall({ runId: "r", scope }, { ok: false, error: { code: "authentication_required" } });
  for (let i = 0; i < 30; i++) gate.afterCall({ runId: "r", scope }, ok(110_000, 105_000, 1_000));
  let loop = [prompt("p")];
  for (let i = 0; i < 6; i++) loop = [...loop, ...step(i, "os_file_read", { path: "src/store.ts", startLine: i }, "x")];
  call(gate, "r", loop);
  const kinds = gate.ledger.list(JSON.stringify(["owner", "viper", ""])).map((a) => `${a.kind}/${a.severity}`);
  assert.deepEqual(kinds.sort(), ["loop/warn", "model_error/critical", "token_leak/warn"]);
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
    assert.equal(off.runContextNotice(scope), undefined);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("audit API: account-scoped list, resolve one / all, resolved anomalies are never announced to a run", async () => {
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
  assert.equal((await app.inject({ method: "POST", url: `/api/pro/self-check/${a.id}/resolve`, headers: { authorization: "Bearer other" } })).statusCode, 404, "cannot touch another account");
  assert.match(sharedSelfCheck().runContextNotice({ actorId: "owner", appId: "viper" }) ?? "", /tool y/);
  assert.doesNotMatch(sharedSelfCheck().runContextNotice({ actorId: "owner", appId: "viper" }) ?? "", /loop x/);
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
  assert.equal((await tools.get("self_check_list").handler({ includeResolved: false, limit: 20 })).structuredContent.anomalies.length, 0);
  const none = new Map();
  registerSelfCheckTools({ registerTool: (name, meta, handler) => none.set(name, handler) }, undefined);
  assert.equal((await none.get("self_check_list")({ includeResolved: false, limit: 5 })).isError, true, "no scope, no data");
});

test("token economy: failing tests are not anomalies; notify off records silently; next-run notices at most once per 6 hours", () => {
  // failing checks during normal work (TDD / fixing) are results, not a sick Viper
  const tdd = new SelfCheckGate(new AnomalyLedger(), true, () => true);
  let work = [prompt("p")];
  for (let i = 0; i < 5; i++) work = [...work, ...step(i, "os_shell_exec", { command: "npm test" }, "1 failing", "error")];
  work = [...work, ...step(9, "os_project_check", {}, "2 errors", "error")];
  assert.doesNotMatch(texts(call(tdd, "tdd", work)), /SELF-CHECK/);
  assert.equal(tdd.ledger.list(JSON.stringify(["owner", "viper", ""])).length, 0);
  // notify off: recorded for the audit page, nothing in any prompt
  const silent = new SelfCheckGate(new AnomalyLedger(), true, () => false);
  let broken = [prompt("p")];
  for (let i = 0; i < 4; i++) broken = [...broken, ...step(i, "os_shell_exec", { command: `missing-${i}` }, "CommandNotFoundException", "error")];
  assert.doesNotMatch(texts(call(silent, "s1", broken)), /SELF-CHECK/);
  assert.equal(silent.ledger.list(JSON.stringify(["owner", "viper", ""])).length, 1, "still recorded for Settings > Self-check");
  assert.equal(silent.runContextNotice(scope), undefined);
  assert.equal(silent.ledger.list(JSON.stringify(["owner", "viper", ""]))[0].notifiedAt, undefined, "not consumed while silent");
  // cooldown: pending anomalies are announced together, at most once per 6 hours
  let clock = 0;
  const paced = new SelfCheckGate(new AnomalyLedger(), true, () => true, () => clock);
  const record = (runId) => paced.ledger.record({ scopeKey: JSON.stringify(["owner", "viper", ""]), runId, kind: "loop", key: "loop:a", severity: "warn", summary: runId });
  record("r1");
  assert.match(paced.runContextNotice(scope), /r1/);
  record("r2"); record("r3");
  clock = 5 * 60 * 60 * 1000;
  assert.equal(paced.runContextNotice(scope), undefined, "inside the cooldown");
  clock = 6 * 60 * 60 * 1000 + 1;
  const later = paced.runContextNotice(scope);
  assert.match(later, /r3[\s\S]*r2|r2[\s\S]*r3/, "both pending ones together");
  assert.doesNotMatch(later, /self_check_list|self_check_resolve/, "no tool names: mentioning them invites a tool-list change mid-conversation");
});

test("a cache rewrite right after the tool list changed (tool discovery) is not an anomaly; one without a tool change is", () => {
  const gate = new SelfCheckGate(new AnomalyLedger(), true, () => true);
  const history = [prompt("p"), ...step(1, "os_file_read", { path: "a" }, "x")];
  const tools = (...names) => names.map((name) => ({ name }));
  const at = (runId, toolList, read, write) => {
    const { analysis, messages } = applySmartContext(history, { observationMasking: false });
    gate.beforeCall({ runId, scope, tools: toolList }, history, analysis.steps, messages);
    gate.afterCall({ runId, scope, tools: toolList }, ok(read + write, read, write));
  };
  at("disc", tools("a"), 0, 130_000);
  at("disc", tools("a", "os__elevenlabs_synthesize"), 0, 150_000);
  assert.equal(gate.ledger.list(JSON.stringify(["owner", "viper", ""])).length, 0, "discovery rewrite is expected");
  at("disc", tools("a", "os__elevenlabs_synthesize"), 0, 150_000);
  assert.deepEqual(gate.ledger.list(JSON.stringify(["owner", "viper", ""])).map((a) => a.kind), ["token_leak"], "same tools, full rewrite: reported");
});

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

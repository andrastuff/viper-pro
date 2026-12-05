import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { buildProactiveContext, distillPitfallRule, extractPromptQuery, recordRecoveredPitfall, summarizeToolSnippet, unlearnablePitfallReason } from "../src/runtime/proactive-context.js";
import { setOptimizationSettings } from "../src/runtime/optimization-settings.js";
import { applySmartContext } from "../src/runtime/smart-context.js";
import { wrapSmartModel } from "../src/runtime/smart-gateway.js";
import { DirtyFileTracker } from "../src/tools/os/dirty-files.js";
import { resolveTargetedChecks, targetedProjectCheck } from "../src/tools/os/targeted-check.js";
import { parseAppConfig } from "../src/config/env.js";
import { LOCAL_EVALUATOR_DIGEST, localWorktreeEvaluator } from "../src/evolution/local-evaluator.js";
import { selectEvolutionEvaluator } from "../src/evolution/evaluation.js";
import { gitCommand } from "../src/tools/os/git.js";
import { SecretBox } from "../src/auth/crypto.js";
import { AntigravitySignatureStore } from "../src/models/antigravity/signatures.js";
import { toAntigravityRequest } from "../src/models/antigravity/request.js";
import { sanitizeSchema } from "../src/models/antigravity/schema.js";
import { grepFiles } from "../src/tools/os/files/grep.js";
import { ProjectMemoryStore } from "../src/memory/store.js";
import { EvolutionService } from "../src/evolution/service.js";
import { dreamingEvolutionTriage } from "../src/evolution/dreaming-triage.js";
import { defaultDreamingSettings } from "../src/dreaming/contracts.js";
import { decideProTool } from "../src/runtime/tool-policy.js";

const scope = { actorId: "a1", appId: "viper-pro" };

test("evolution triage requires an operator and enabled audit and only reads scoped status", async () => {
  let enabled = false;
  const queries = [];
  const db = { dialect: "sqlite", query: async (sql, params) => {
    queries.push({ sql, params });
    if (sql.includes("dreaming_settings")) return { rows: [{ body: JSON.stringify({ ...defaultDreamingSettings("installation_audit", "UTC"), enabled }) }] };
    return { rows: sql.includes("model_calls") ? [{ id: "m1", status: "failed", code: "timeout" }] : [] };
  } };
  const triage = dreamingEvolutionTriage(db, () => Date.parse("2026-11-28T00:00:00Z"));
  const service = new EvolutionService("unused", { operator: s => s.actorId === "a1" }, {}, async () => ({}), false, undefined, triage);
  assert.throws(() => service.triage({ ...scope, actorId: "other" }), /operator/);
  assert.equal(queries.length, 0);
  await assert.rejects(service.triage(scope), /not enabled/);
  assert.equal(queries.length, 1);
  enabled = true;
  const result = await service.triage(scope);
  assert.equal(result.candidates[0].status, "needs_reproduction");
  const readonly = new Set(["evolution_triage"]);
  assert.equal(decideProTool({ safeMode: true, requireDocker: false }, readonly, "evolution_triage"), "execute");
  assert.equal(decideProTool({ safeMode: true, requireDocker: false }, readonly, "evolution_propose"), "requires_approval");
  assert.equal(decideProTool({ safeMode: true, requireDocker: false }, readonly, "evolution_propose_from_audit"), "requires_approval");
  assert.equal(decideProTool({ safeMode: true, requireDocker: false }, readonly, "evolution_prepare"), "requires_approval");
  assert.ok(queries.every(query => query.sql.trimStart().startsWith("SELECT")));
  assert.ok(queries.every(query => query.params[0] === scope.appId || query.params[0] === JSON.stringify(["installation_audit", scope.appId])));
});

test("audit proposals retain scoped evidence, reject duplicates and require approval policy", async () => {
  const fingerprint = "a".repeat(64);
  const candidate = { fingerprint, kind: "model", count: 2, total: 10, evidence: ["event-1"], status: "needs_reproduction",
    goal: "Investigate model failures", acceptance: ["Reproduce the issue"] };
  const open = [];
  const store = { openAuditProposals: async () => open, create: async (_scope, goal, acceptance, provenance) => {
    const body = { goal, acceptance, provenance }; open.push(body); return body;
  } };
  const service = new EvolutionService("unused", { operator: s => s.actorId === "a1" }, store, async () => ({}), false, undefined,
    async () => ({ candidates: [candidate] }));
  await assert.rejects(service.proposeFromAudit({ ...scope, actorId: "other" }, fingerprint), /operator/);
  await assert.rejects(service.proposeFromAudit(scope, "b".repeat(64)), /no longer present/);
  const proposal = await service.proposeFromAudit(scope, fingerprint);
  assert.equal(proposal.provenance.reproduced, false);
  assert.deepEqual(proposal.provenance.evidence, ["event-1"]);
  await assert.rejects(service.proposeFromAudit(scope, fingerprint), /already has an open proposal/);
  open.push(...Array.from({ length: 4 }, (_, i) => ({ provenance: { type: "dreaming_audit", fingerprint: String(i).repeat(64) } })));
  const next = { ...candidate, fingerprint: "b".repeat(64) };
  const capped = new EvolutionService("unused", { operator: () => true }, store, async () => ({}), false, undefined,
    async () => ({ candidates: [next] }));
  await assert.rejects(capped.proposeFromAudit(scope, next.fingerprint), /Too many open audit proposals/);
});

const sysMsg = (id, text) => ({ id, role: "system", content: [{ type: "text", text }] });
const userMsg = (id, text) => ({ id, role: "user", content: [{ type: "text", text }] });
const callMsg = (id, calls) => ({
  id, role: "assistant", content: [],
  toolCalls: calls.map(c => ({ id: c.id, name: c.name, arguments: c.arguments })),
});
const toolMsg = (id, toolCallId, text, outcome = "success") => ({
  id, role: "tool", toolCallId, outcome, content: [{ type: "text", text }],
});

test("proactive context offers passive skill candidates and flags repeatedly failing skill_execute", async () => {
  const now = Date.now();
  const run = (runId, tool, status, at = now - 1000) => ({ runId, tool, status, at, external: false });
  const rows = [];
  for (const runId of ["a", "b", "c"]) {
    rows.push(run(runId, "os_file_edit", "succeeded"), run(runId, "os_grep", "succeeded"), run(runId, "os_project_check", "succeeded"));
  }
  rows.push(run("x", "skill_execute", "failed"), run("y", "skill_execute", "failed"), run("z", "skill_execute", "succeeded"));
  const deps = {
    progress: { recent: async () => [] },
    memory: { search: async () => ({ items: [], hasMore: false }), save: async () => { throw new Error("not used"); } },
    procedures: { search: async () => ({ items: [], hasMore: false }) },
    readLedger: async () => rows,
  };
  const block = await buildProactiveContext(deps, scope, [userMsg("u3", "perbaiki build dan test core")]);
  assert.ok(block);
  assert.match(block, /Pola .*berhasil di 3 run/);
  assert.match(block, /skill_execute gagal 2x dalam 7 hari/);
});

test("proactive context skips greetings, injects tasks/memories/procedures/ledger gracefully, and guards secret auto-capture", async () => {
  assert.equal(extractPromptQuery([userMsg("u1", "halo")]), "");
  assert.match(extractPromptQuery([userMsg("u1", "perbaiki error build typescript di core")]), /perbaiki error build/);

  const saved = [];
  const block = await buildProactiveContext({
    progress: {
      recent: async () => [
        { project_id: "core", task_id: "t1", body: { status: "blocked", goal: "Fix Antigravity schema" } },
        { project_id: "core", task_id: "t2", body: { status: "working", goal: "Optimize tool schemas" } },
        { project_id: "core", task_id: "t3", updated_at: "2020-01-01T00:00:00.000Z", body: { status: "working", goal: "Stale abandoned task" } },
      ],
    },
    memory: {
      search: async () => ({
        items: [
          { id: "m1", project: "core", kind: "pitfall", title: "PowerShell &&", snippet: "Gunakan ; pada PowerShell 5.1", score: 1, tags: [], updatedAt: "", revision: 1, expiresAt: null, updatedBy: "u" },
          { id: "m2", project: "core", kind: "pitfall", title: "Expired pitfall", snippet: "Should not appear", score: 1, tags: [], updatedAt: "", revision: 1, expiresAt: "2020-01-01T00:00:00.000Z", updatedBy: "u" },
        ],
        hasMore: false,
      }),
      save: async () => { throw new Error("not used"); },
    },
    procedures: { search: async () => { throw new Error("transient outage"); } },
    readLedger: async () => [
      { runId: "r1", tool: "os_shell_exec", status: "failed", at: 1, external: false },
      { runId: "r1", tool: "os_shell_exec", status: "succeeded", at: 2, external: false },
      { runId: "r2", tool: "os_shell_exec", status: "failed", at: 3, external: false },
      { runId: "r3", tool: "os_shell_exec", status: "failed", at: 4, external: false },
    ],
  }, scope, [userMsg("u2", "jalankan npm test di powershell")]);

  assert.ok(block);
  assert.match(block, /KONTEKS PROAKTIF/);
  assert.match(block, /blocked.*Fix Antigravity schema/);
  assert.match(block, /working.*Optimize tool schemas/);
  assert.doesNotMatch(block, /Stale abandoned task/);
  assert.match(block, /\[memori:pitfall\] PowerShell &&/);
  assert.doesNotMatch(block, /Expired pitfall/);
  assert.match(block, /\[ledger\].*os_shell_exec/);

  const memSaver = {
    save: async (_s, input) => { saved.push(input); return input; },
  };
  assert.equal(await recordRecoveredPitfall(memSaver, scope, "os_shell_exec", "token=sk_secret1234567890abcdef", "ok"), false);
  assert.equal(await recordRecoveredPitfall(memSaver, scope, "os_grep", '{"error":"Call this tool separately; it was not executed."}', "{}"), false);
  assert.equal(saved.length, 0);
  assert.equal(await recordRecoveredPitfall(memSaver, scope, "os_shell_exec", "Unexpected && token", "Replaced && with ;"), true);
  assert.equal(saved.length, 1);
  assert.equal(saved[0].kind, "pitfall");
  const ttlDays = (Date.parse(saved[0].expiresAt) - Date.now()) / (24 * 3600 * 1000);
  assert.ok(ttlDays > 6.5 && ttlDays <= 7.1, `expected ~7 day TTL, got ${ttlDays}`);

  // JSON error & truncated JSON are distilled cleanly instead of raw JSON fragments
  assert.equal(
    summarizeToolSnippet('{"error":{"code":"invalid_value","field":"delaySeconds","message":"must be >= 5"},"status":"not_dispatched"}'),
    "invalid_value/delaySeconds: must be >= 5",
  );
  assert.equal(
    summarizeToolSnippet('{"error":{"message":"ENOENT stat missing.ts"},"extra":"' + "x".repeat(200)),
    "ENOENT stat missing.ts",
  );
  assert.equal(
    summarizeToolSnippet('{"content":"/**\\n * huge file body\\n */"}'),
    "keys: content",
  );
});

test("smart working memory preserves edited-file baselines and old observations, and preserves system prompt prefix", () => {
  const staticSys = sysMsg("viper-pro-instructions", "STATIC_PROMPT_PREFIX");
  const dynamicSys = sysMsg("viper-pro-run-context", "Hari ini: 2026-11-27");
  const msgs = [
    staticSys,
    dynamicSys,
    userMsg("u1", "refactor foo.ts"),
    callMsg("a1", [{ id: "c1", name: "os_file_read", arguments: { path: "src/foo.ts" } }]),
    toolMsg("t1", "c1", "const old = 1;\n" + "x".repeat(300)),
    // step 2: edit src/foo.ts -> the read above is superseded
    callMsg("ae", [{ id: "ce", name: "os_file_edit", arguments: { path: "src/foo.ts", target: "1", replacement: "2" } }]),
    toolMsg("te", "ce", '{"ok":true}'),
  ];
  const greps = 8;
  for (let i = 0; i < greps; i++) {
    msgs.push(callMsg(`ag${i}`, [{ id: `cg${i}`, name: "os_grep", arguments: { pattern: `p${i}` } }]));
    msgs.push(toolMsg(`tg${i}`, `cg${i}`, `match line ${i}\n` + "y".repeat(600)));
  }

  const { messages, analysis } = applySmartContext(msgs);
  assert.equal(messages[0], staticSys); // system #0 stays untouched (cacheable)
  assert.equal(messages[1], dynamicSys, "the run-context system message is never rewritten (it sits before the whole history)");
  const toolT1 = messages.find(m => m.id === "t1");
  assert.match(toolT1.content[0].text, /const old = 1/);
  assert.match(messages.find(m => m.id === "tg0").content[0].text, /match line 0/);

  assert.deepEqual(analysis.dirtyFiles, ["src/foo.ts"]);
  const editNote = messages.find(m => m.id === "te").content.map(b => b.text).join("");
  assert.match(editNote, /\[VERIFIKASI TERTUNDA\].*src\/foo\.ts/, "the reminder is attached to the edit result, not to the system message");
  const notes = messages.filter(m => m.role === "tool" && m.content.some(b => /VERIFIKASI TERTUNDA/.test(b.text ?? "")));
  assert.equal(notes.length, 1, "the reminder is attached once, not repeated on every later step");
});

test("prompt-cache stability: every earlier message stays byte-identical", () => {
  const msgs = [
    sysMsg("s0", "STATIC"), sysMsg("s1", "DYNAMIC"), userMsg("u1", "work"),
    callMsg("a0", [{ id: "c0", name: "os_file_read", arguments: { path: "src/a.ts" } }]),
    toolMsg("t0", "c0", "a".repeat(900)),
  ];
  const steps = 12;
  let previous = applySmartContext(msgs).messages;
  let prefixChanges = 0;
  for (let i = 1; i <= steps; i++) {
    // every 5th step edits a code file (changes the dirty set), the rest are noisy reads/greps
    const call = i % 5 === 0
      ? { id: `c${i}`, name: "os_file_edit", arguments: { path: `src/f${i}.ts`, target: "1", replacement: "2" } }
      : { id: `c${i}`, name: i % 2 ? "os_grep" : "os_file_read", arguments: i % 2 ? { pattern: `p${i}` } : { path: `src/r${i}.ts` } };
    msgs.push(callMsg(`a${i}`, [call]), toolMsg(`t${i}`, `c${i}`, i % 5 === 0 ? '{"ok":true}' : `out ${i}\n` + "z".repeat(700)));
    const next = applySmartContext(msgs).messages;
    if (JSON.stringify(next.slice(0, previous.length)) !== JSON.stringify(previous)) prefixChanges++;
    previous = next;
  }
  assert.equal(prefixChanges, 0);
});

test("unique file reads, custom tool payloads, and errors stay in context", () => {
  const msgs = [
    sysMsg("s0", "STATIC"),
    userMsg("u1", "inspect"),
    callMsg("a1", [{ id: "c1", name: "os_file_read", arguments: { path: "src/big.ts" } }]),
    toolMsg("t1", "c1", JSON.stringify({ path: "src/big.ts", sha256: "abcdef1234567890", startLine: 1, endLine: 50, totalLines: 120, content: "x".repeat(700) })),
    callMsg("a2", [{ id: "c2", name: "ext_custom_tool", arguments: { q: "big" } }]),
    toolMsg("t2", "c2", "payload ".repeat(200)),
    callMsg("a3", [{ id: "c3", name: "ext_custom_tool", arguments: { q: "small" } }]),
    toolMsg("t3", "c3", "small ok payload"),
    callMsg("a4", [{ id: "c4", name: "os_shell_exec", arguments: { command: "npm test" } }]),
    toolMsg("t4", "c4", JSON.stringify({ exitCode: 1, stderr: "TypeError: boom\n" + "at stack\n".repeat(150) }), "error"),
  ];
  for (let i = 0; i < 8; i++) {
    msgs.push(callMsg(`ap${i}`, [{ id: `cp${i}`, name: "os_grep", arguments: { pattern: `k${i}` } }]));
    msgs.push(toolMsg(`tp${i}`, `cp${i}`, "ok"));
  }
  const { messages } = applySmartContext(msgs);
  const t1 = messages.find(m => m.id === "t1").content[0].text;
  assert.equal(t1, msgs.find(m => m.id === "t1").content[0].text, "code the model read is never masked (masking it caused a 316-read loop)");

  const t2 = messages.find(m => m.id === "t2").content[0].text;
  assert.equal(t2, "payload ".repeat(200));

  const t3 = messages.find(m => m.id === "t3").content[0].text;
  assert.equal(t3, "small ok payload");

  const t4 = messages.find(m => m.id === "t4").content[0].text;
  assert.match(t4, /TypeError: boom/);
});

test("dirty-file guard reminds once after 3 unverified steps and clears on npm test / os_project_check", () => {
  const msgs = [
    sysMsg("s0", "STATIC"),
    userMsg("u1", "edit and forget"),
    callMsg("a1", [{ id: "c1", name: "os_file_edit", arguments: { path: "src/app.ts", target: "1", replacement: "2" } }]),
    toolMsg("t1", "c1", '{"ok":true}'),
    callMsg("a2", [{ id: "c2", name: "os_grep", arguments: { pattern: "x" } }]),
    toolMsg("t2", "c2", "ok"),
    callMsg("a3", [{ id: "c3", name: "os_grep", arguments: { pattern: "y" } }]),
    toolMsg("t3", "c3", "ok"),
    callMsg("a4", [{ id: "c4", name: "os_grep", arguments: { pattern: "z" } }]),
    toolMsg("t4", "c4", "ok"),
  ];
  const beforeCheck = applySmartContext(msgs);
  assert.deepEqual(beforeCheck.analysis.dirtyFiles, ["src/app.ts"]);
  const guardNotes = beforeCheck.messages.filter(m => m.role === "tool" && m.content.some(b => /DIRTY-FILE GUARD/.test(b.text ?? "")));
  assert.equal(guardNotes.length, 1);
  assert.equal(guardNotes[0].id, "t4");

  // Running npm test clears dirtyFiles
  const afterCheck = applySmartContext([
    ...msgs,
    callMsg("a5", [{ id: "c5", name: "os_shell_exec", arguments: { command: "npm test" } }]),
    toolMsg("t5", "c5", '{"exitCode":0}'),
  ]);
  assert.deepEqual(afterCheck.analysis.dirtyFiles, []);
});

test("thrashing guard triggers on repeated identical failures or edit-fail loops, and smart gateway forwards transformed messages", async () => {
  const base = [
    sysMsg("s0", "STATIC"),
    sysMsg("s1", "DYNAMIC"),
    userMsg("u1", "fix test"),
    callMsg("a1", [{ id: "c1", name: "os_file_edit", arguments: { path: "src/a.ts", target: "1", replacement: "2" } }]),
    toolMsg("t1", "c1", '{"ok":true}'),
    callMsg("a2", [{ id: "c2", name: "os_shell_exec", arguments: { command: "npm test" } }]),
    toolMsg("t2", "c2", '{"exitCode":1,"stderr":"boom"}', "error"),
    callMsg("a3", [{ id: "c3", name: "os_file_edit", arguments: { path: "src/a.ts", target: "2", replacement: "3" } }]),
    toolMsg("t3", "c3", '{"ok":true}'),
    callMsg("a4", [{ id: "c4", name: "os_shell_exec", arguments: { command: "npm test" } }]),
    toolMsg("t4", "c4", '{"exitCode":1,"stderr":"boom"}', "error"),
    callMsg("a5", [{ id: "c5", name: "os_file_edit", arguments: { path: "src/a.ts", target: "3", replacement: "4" } }]),
    toolMsg("t5", "c5", '{"ok":true}'),
    // Direct tool recovery (without intervening code edit) triggers pitfall callback
    callMsg("a6", [{ id: "c6", name: "os_grep", arguments: { pattern: "[invalid" } }]),
    toolMsg("t6", "c6", '{"error":"Invalid regex"}', "error"),
    callMsg("a7", [{ id: "c7", name: "os_grep", arguments: { pattern: "valid" } }]),
    toolMsg("t7", "c7", '{"matches":[]}'),
  ];

  let seenReq;
  const recovered = [];
  const wrapped = wrapSmartModel({
    provider: "test",
    model: "test-model",
    gateway: {
      capabilities: { toolCalling: true, streaming: false, structuredOutput: false, contentTypes: ["text"] },
      generate: async (req) => { seenReq = req; return { ok: true, decision: { kind: "final", text: "ok" }, usage: {} }; },
    },
  }, {
    listDirtyFiles: () => ["src/extra.ts"], // accepted for compatibility, never injected (it changes between steps)
    onPitfallRecovered: (_s, p) => { recovered.push(p); },
  });

  await wrapped.gateway.generate({
    scope, conversationId: "conv1", runId: "run1", stepId: "step1", modelCallId: "mc1",
    model: "test-model", messages: base, tools: [], maxOutputTokens: 100,
  });

  assert.equal(seenReq.messages[1], base[1], "the dynamic system message is forwarded untouched");
  const text = (id) => seenReq.messages.find(m => m.id === id).content.map(b => b.text ?? "").join("");
  assert.doesNotMatch(text("t1") + text("t2") + text("t3"), /THRASHING GUARD/, "no alert before the pattern exists");
  assert.match(text("t4"), /\[THRASHING GUARD\].*npm test|\[THRASHING GUARD\][\s\S]*berulang/, "attached to the step that caused it: the 2nd identical failing check");
  assert.doesNotMatch(text("t5") + text("t6") + text("t7"), /THRASHING GUARD/, "and not repeated while the same alert stays active");
  assert.doesNotMatch(JSON.stringify(seenReq.messages), /src\/extra\.ts/, "the tracker's per-step list is not injected");
  assert.equal(recovered.length, 1);
  assert.equal(recovered[0].tool, "os_grep");
});

test("dirty file tracker & targeted check detect cross-file TypeScript breakage in monorepo subpackages", async () => {
  const tracker = new DirtyFileTracker();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-targeted-"));
  try {
    const pkg = path.join(root, "packages", "core");
    await fs.mkdir(path.join(pkg, "src"), { recursive: true });
    await fs.mkdir(path.join(pkg, "tests"), { recursive: true });
    // Symlink node_modules/typescript from apps/core so targeted typecheck runs real tsc
    const coreTs = path.resolve("node_modules");
    await fs.symlink(coreTs, path.join(pkg, "node_modules"), "junction");

    await fs.writeFile(path.join(pkg, "tsconfig.json"), JSON.stringify({
      compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true },
      include: ["src/**/*.ts"],
    }));
    await fs.writeFile(path.join(pkg, "src", "math.ts"), "export function add(a: number, b: number, c: number): number { return 'bad'; }\n");
    await fs.writeFile(path.join(pkg, "src", "consumer.ts"), "import { add } from './math.js';\nexport const total = add(1, 2);\n");
    await fs.writeFile(path.join(pkg, "tests", "math.test.mjs"), "import test from 'node:test'; import assert from 'node:assert/strict'; test('math ok', () => assert.equal(1, 1));\n");

    tracker.recordModified(root, "README.md"); // non-code ignored
    tracker.recordModified(root, "output/report.json"); // output artifacts ignored
    tracker.recordModified(root, "projects/audit/findings-147.json"); // audit data ignored
    tracker.recordModified(root, "projects/audit/report_2.json"); // report JSON ignored
    assert.deepEqual(tracker.listDirty(root), []);
    const noNoise = tracker.syncToolResult("os_file_write", { path: "projects/audit/report_2.json" }, { ok: true }, root);
    assert.equal(noNoise.dirtyFilesRemaining, undefined);
    tracker.recordModified(root, "packages/core/src/math.ts");
    tracker.recordModified(root, "packages/ui/src/app.ts");
    assert.deepEqual(tracker.listDirty(pkg), ["src/math.ts"]);

    const plan = await resolveTargetedChecks(root, tracker.listDirty(root));
    assert.equal(plan.cwd.replace(/\\/g, "/"), pkg.replace(/\\/g, "/"));
    assert.deepEqual(plan.tests, ["tests/math.test.mjs"]);

    const check = await targetedProjectCheck({ cwd: root }, tracker.listDirty(root));
    assert.equal(check.ok, false);
    assert.ok(Array.isArray(check.crossFileDiagnostics) && check.crossFileDiagnostics.length > 0);
    assert.ok(check.crossFileDiagnostics.every(d => /consumer\.ts/.test(d.file)));

    tracker.clearDirty(pkg);
    assert.deepEqual(tracker.listDirty(root), ["packages/ui/src/app.ts"]);
    tracker.clearDirty(root);
    assert.deepEqual(tracker.listDirty(root), []);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("audit regressions: MCP JSON evidence survives edits, text exitCode snippets never false-fail, and TDD skips pitfall capture", () => {
  const jsonTool = (id, toolCallId, data, outcome = "success", extra = []) => ({
    id, role: "tool", toolCallId, outcome,
    content: [{ type: "text", text: "OS result attached." }, { type: "json", data }, ...extra],
  });
  const msgs = [
    sysMsg("s0", "STATIC"),
    sysMsg("s1", "DYNAMIC"),
    userMsg("u1", "audit"),
    // Read containing literal '"exitCode": 1' inside file text should NOT count as tool failure!
    callMsg("a0", [{ id: "c0", name: "os_file_read", arguments: { path: "src/test.ts" } }]),
    jsonTool("t0", "c0", { path: "src/test.ts", content: 'const sample = {"exitCode": 1}; ' + "a".repeat(600) }),
    // TDD cycle: test fails -> edit fixes code -> test passes (must NOT create a tool pitfall!)
    callMsg("a1", [{ id: "c1", name: "os_shell_exec", arguments: { command: "npm test" } }]),
    jsonTool("t1", "c1", { exitCode: 1, stderr: "AssertionError" }, "error"),
    callMsg("a2", [{ id: "c2", name: "os_file_edit", arguments: { path: "src/test.ts", target: "1", replacement: "2" } }]),
    jsonTool("t2", "c2", { ok: true }),
    callMsg("a3", [{ id: "c3", name: "os_shell_exec", arguments: { command: "npm test" } }]),
    jsonTool("t3", "c3", { exitCode: 0, stdout: "ok" }),
  ];

  for (let i = 0; i < 8; i++) {
    msgs.push(callMsg(`af${i}`, [{ id: `cf${i}`, name: "os_directory_list", arguments: { path: `d${i}` } }]), toolMsg(`tf${i}`, `cf${i}`, "ok"));
  }
  const { messages, analysis } = applySmartContext(msgs);
  assert.equal(analysis.steps[0].logicalOk, true);
  assert.equal(analysis.recoveredPitfalls.length, 0);
  const originalRead = messages.find(m => m.id === "t0");
  assert.deepEqual(originalRead.content, msgs.find(m => m.id === "t0").content);
});

test("proactive skill injection surfaces closely matching skills and suppresses weak noise", async () => {
  const skills = [
    { name: "media-downloader", description: "Download TikTok, YouTube, Instagram video and audio with yt-dlp and ffmpeg", runtimes: ["shell"], tags: ["video", "tiktok"] },
    { name: "excel-pivot", description: "Analyze Excel spreadsheets and pivot tables", runtimes: ["python"], tags: ["xlsx"] },
  ];
  const matched = await buildProactiveContext({
    listSkills: async () => skills,
  }, scope, [userMsg("u1", "tolong download video tiktok pakai yt-dlp")]);
  assert.ok(matched);
  assert.match(matched, /\[skill\] media-downloader/);
  assert.doesNotMatch(matched, /excel-pivot/);

  // Even 1 shared keyword on a tiny 2-skill catalog must still meet threshold without dropping valid matches
  const shortMatch = await buildProactiveContext({
    listSkills: async () => skills,
  }, scope, [userMsg("u1b", "buat video")]);
  assert.ok(shortMatch);
  assert.match(shortMatch, /\[skill\] media-downloader/);

  const noisy = await buildProactiveContext({
    listSkills: async () => skills,
  }, scope, [userMsg("u2", "ceritakan sejarah kopi nusantara secara singkat")]);
  assert.equal(noisy, undefined);
});

test("local worktree evolution evaluator verifies syntax/typecheck/tests without Docker and blocks restricted paths", async () => {
  const env = { VIPER_CURSOR_SECRET: "ab".repeat(32) };
  const nonDockerCfg = parseAppConfig(env);
  const selected = selectEvolutionEvaluator(nonDockerCfg, false);
  assert.equal(selected.harnessDigest, LOCAL_EVALUATOR_DIGEST);

  const dockerReqCfg = parseAppConfig({ ...env, VIPER_SANDBOX_MODE: "docker-required" });
  const dockerSelected = selectEvolutionEvaluator(dockerReqCfg, false);
  assert.notEqual(dockerSelected.harnessDigest, LOCAL_EVALUATOR_DIGEST);

  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-local-eval-"));
  const sourcePkg = path.join(root, "source", "apps", "core");
  const candidate = path.join(root, "worktree");
  try {
    await fs.mkdir(sourcePkg, { recursive: true });
    await fs.symlink(path.resolve("node_modules"), path.join(sourcePkg, "node_modules"), "junction");

    await fs.mkdir(path.join(candidate, "apps", "core", "src"), { recursive: true });
    await fs.mkdir(path.join(candidate, "apps", "core", "tests"), { recursive: true });
    await fs.writeFile(path.join(candidate, "apps", "core", "tsconfig.json"), JSON.stringify({
      compilerOptions: { target: "ES2022", module: "NodeNext", moduleResolution: "NodeNext", strict: true, noEmit: true },
      include: ["src/**/*.ts"],
    }));
    await fs.writeFile(path.join(candidate, "apps", "core", "src", "calc.ts"), "export function twice(n: number) { return n * 2; }\n");
    await fs.writeFile(path.join(candidate, "apps", "core", "tests", "calc.test.mjs"),
      "import test from 'node:test'; import assert from 'node:assert/strict'; import { twice } from '../src/calc.ts'; test('twice', () => assert.equal(twice(3), 6));\n");

    await gitCommand(candidate, ["init"]);
    await gitCommand(candidate, ["config", "user.email", "test@viper.local"]);
    await gitCommand(candidate, ["config", "user.name", "Test"]);
    await gitCommand(candidate, ["add", "."]);
    await gitCommand(candidate, ["commit", "-m", "base"]);

    // Modify calc.ts cleanly in worktree (no node_modules inside worktree)
    await fs.writeFile(path.join(candidate, "apps", "core", "src", "calc.ts"), "export function twice(n: number) { return n + n; }\n");
    const evaluate = localWorktreeEvaluator(path.join(root, "source"));
    const okEval = await evaluate(candidate, undefined, { goal: "use addition", acceptance: ["passes tsc and test"] });
    assert.equal(okEval.passed, true);
    assert.equal(okEval.harnessDigest, LOCAL_EVALUATOR_DIGEST);
    await assert.rejects(fs.lstat(path.join(candidate, "apps", "core", "node_modules")));

    // Restricted path (.env) must fail closed even when committed on candidate branch
    await fs.writeFile(path.join(candidate, ".env"), "VIPER_TEST=1\n");
    await gitCommand(candidate, ["add", ".env"]);
    await gitCommand(candidate, ["commit", "-m", "sneaky env edit"]);
    const blockedEval = await evaluate(candidate);
    assert.equal(blockedEval.passed, false);
    assert.ok(blockedEval.report.checks.some(c => !c.passed && /safety-boundary/.test(c.name)));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("audit-2: failed old shell errors stay intact past age-decay and successful old grep also stays intact", () => {
  const msgs = [
    sysMsg("s0", "STATIC"),
    sysMsg("s1", "DYNAMIC"),
    userMsg("u1", "debug build"),
    callMsg("a0", [{ id: "c0", name: "os_shell_exec", arguments: { command: "npm run build" } }]),
    toolMsg("t0", "c0", JSON.stringify({ exitCode: 1, stderr: "CRITICAL_TS_ERROR_" + "z".repeat(600) }), "error"),
  ];
  for (let i = 1; i <= 8; i++) {
    msgs.push(callMsg(`ag${i}`, [{ id: `cg${i}`, name: "os_grep", arguments: { pattern: `p${i}` } }]));
    msgs.push(toolMsg(`tg${i}`, `cg${i}`, `hit ${i} ` + "k".repeat(600)));
  }
  const { messages } = applySmartContext(msgs);
  const failedOld = messages.find(m => m.id === "t0");
  assert.match(failedOld.content[0].text, /CRITICAL_TS_ERROR_/);
  const okOldGrep = messages.find(m => m.id === "tg1");
  assert.match(okOldGrep.content[0].text, /hit 1/);
});

test("antigravity batches signature DB loads, caches replays, and memoizes sanitized tool schemas", async () => {
  const rows = new Map();
  let selectCount = 0;
  const pool = {
    query: async (sql, params = []) => {
      if (sql.startsWith("INSERT")) { rows.set(params[0], params[1]); return { rows: [] }; }
      if (sql.startsWith("DELETE")) { rows.delete(params[0]); return { rows: [] }; }
      selectCount += 1;
      if (sql.includes("WHERE key IN")) {
        return { rows: params.filter(k => rows.has(k)).map(k => ({ key: k, value: rows.get(k) })) };
      }
      return { rows: rows.has(params[0]) ? [{ value: rows.get(params[0]) }] : [] };
    },
  };
  const store = new AntigravitySignatureStore(pool, new SecretBox("test-box"));
  await store.save(scope, "conv-1", "c1", JSON.stringify({ signature: "sig1", providerId: "p1" }));
  await store.save(scope, "conv-1", "c2", JSON.stringify({ signature: "sig2", providerId: "p2" }));

  // Fresh store instance simulating cold cache across restart -> 4 calls + 4 results must take only 1 IN(...) query
  const coldStore = new AntigravitySignatureStore(pool, new SecretBox("test-box"));
  selectCount = 0;
  const schema = { type: "object", additionalProperties: false, properties: { x: { type: "string" } } };
  const req = {
    scope, conversationId: "conv-1", maxOutputTokens: 64,
    tools: [{ name: "toolA", description: "desc", inputSchema: schema }],
    messages: [
      { role: "assistant", content: [], toolCalls: [
        { id: "c1", name: "t1", arguments: {} },
        { id: "c2", name: "t2", arguments: {} },
      ] },
      { role: "tool", toolCallId: "c1", outcome: "success", content: [{ type: "text", text: "r1" }] },
      { role: "tool", toolCallId: "c2", outcome: "success", content: [{ type: "text", text: "r2" }] },
    ],
  };
  const first = await toAntigravityRequest(req, coldStore);
  assert.equal(selectCount, 1);
  assert.equal(first.contents[0].parts[0].thoughtSignature, "sig1");
  // Replay on cached store uses 0 DB queries and returns cached sanitized schema object
  await toAntigravityRequest(req, coldStore);
  assert.equal(selectCount, 1);
  assert.equal(sanitizeSchema(schema), sanitizeSchema(schema));
});

test("os_grep skips .viper worktree/tmp artifacts and binary files while finding source matches", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "viper-grep-opt-"));
  try {
    await fs.mkdir(path.join(root, ".viper", "worktrees", "w1"), { recursive: true });
    await fs.mkdir(path.join(root, ".viper-cache"), { recursive: true });
    await fs.mkdir(path.join(root, "src"), { recursive: true });
    await fs.writeFile(path.join(root, ".viper", "worktrees", "w1", "stale.ts"), "FIND_ME_TARGET\n");
    await fs.writeFile(path.join(root, ".viper-cache", "cached.ts"), "FIND_ME_TARGET\n");
    await fs.writeFile(path.join(root, "src", "photo.png"), "FIND_ME_TARGET\n");
    await fs.writeFile(path.join(root, "src", "real.ts"), "export const x = 'FIND_ME_TARGET';\n");

    const lit = await grepFiles({ path: root, pattern: "FIND_ME_TARGET" });
    assert.equal(lit.totalMatches, 1);
    assert.match(lit.matches[0].file, /real\.ts$/);

    const reg = await grepFiles({ path: root, pattern: "FIND_ME_[A-Z]+", isRegex: true });
    assert.equal(reg.totalMatches, 1);
    assert.match(reg.matches[0].file, /real\.ts$/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("ProjectMemoryStore caches workspace search index across queries and invalidates on write/edit/forget", async () => {
  const records = new Map();
  let fullScanCalls = 0;
  const fakePool = {
    dialect: "sqlite",
    transaction: async (fn) => fn(fakePool),
    query: async (sql, params = []) => {
      if (sql.includes("INSERT INTO viper_pro.project_memory")) {
        records.set(params[0], {
          id: params[0], workspace_id: params[1], project_id: params[2], title_key: params[3],
          kind: params[4], title: params[5], body: params[6], tags: params[7],
          created_by: params[8], updated_by: params[8], created_at: params[9], updated_at: params[9], expires_at: params[10], revision: 1,
        });
        return { rows: [], rowCount: 1 };
      }
      if (sql.includes("max(revision)")) {
        const list = [...records.values()];
        return { rows: [{ n: list.length, max_rev: list[0]?.revision ?? 0, latest: list[0]?.updated_at ?? "", min_exp: null }] };
      }
      if (sql.includes("SELECT count(*)")) return { rows: [{ n: records.size }] };
      if (sql.includes("SELECT id,revision,expires_at")) return { rows: [] };
      if (sql.startsWith("DELETE FROM viper_pro.project_memory")) {
        const ok = records.delete(params[1]);
        return { rows: [], rowCount: ok ? 1 : 0 };
      }
      fullScanCalls += 1;
      return { rows: [...records.values()] };
    },
  };
  const mem = new ProjectMemoryStore(fakePool, "ws-cache-1");
  const saved = await mem.save(scope, { project: "core", kind: "fact", title: "Cache works", body: "Indexed once per change", tags: ["perf"] });
  assert.equal((await mem.search("Indexed", {})).total, 1);
  assert.equal((await mem.search("Cache", {})).total, 1);
  assert.equal(fullScanCalls, 1); // 2 searches = only 1 full table scan + buildDocs!

  await mem.forget(saved.id, saved.revision);
  assert.equal((await mem.search("Indexed", {})).total, 0);
  assert.equal(fullScanCalls, 2); // invalidated cleanly after forget!
});

test("distillPitfallRule keeps actionable rules and recordRecoveredPitfall respects noise filter & autoPitfallMemory switch", async () => {
  assert.match(distillPitfallRule("os__browser_fetch", "RESOURCE_LIMIT exceeded", '{"maxChars":4000}') ?? "", /Batasi ukuran output/);
  assert.equal(distillPitfallRule("os__email_send", "RESOURCE_LIMIT exceeded", '{"to":"a@b.c"}'), undefined, "no narrowing parameter, no lesson");
  assert.match(distillPitfallRule("os__os_file_edit", "expectedSha256 must match", "{}") ?? "", /SHA-256 hex 64 karakter/);

  const saved = [];
  const fakeMem = { save: async (_s, input) => { saved.push(input); return input; } };

  // Noise errors must be filtered out (real rows observed in pro.db, 2026-12-05)
  const noise = [
    ["os__os_project_check", "Command failed; inspect the structured result"],
    ["os__os_project_check", 'Check ran and reported issues; inspect structured checks and fix them. {"ok":false}'],
    ["os__viper_usage", 'Usage failed; inspect the structured result. {"error":{"message":"no such column: started_at"}}'],
    ["os__python_execute", "Python execution failed; inspect diagnostics and correct the code."],
    ["os__artifact_publish", 'No file could be published; inspect errors. {"error":"ENOENT: no such file"}'],
    ["os__job_status", '{"state":"failed"}'],
    ["os__job_status", 'Job result attached. {"state":"timed_out"}'],
    ["os__os_file_write", "EXECUTION_FAILED: No successful result is confirmed"],
    ["os__os_shell_exec", "Prior call settled without further dispatch"],
    ["os__os_git_worktree_create", "permission: Approval expired before execution."],
    ["os__web_search", "must NOT have additional properties"],
    ["os__skill_read", "invalid_value: Tool arguments do not match the advertised schema: / must have required property 'skill'"],
    ["os__project_memory_search", "invalid_value/limit: /limit must be <= 20"],
    ["os__os_image_read", "PATH_NOT_FOUND: missing"],
    ["os__skill_list", "[Tool output compacted (185 bytes omitted)]"],
  ];
  for (const [tool, error] of noise) {
    assert.equal(await recordRecoveredPitfall(fakeMem, scope, tool, error, '{"query":"ok"}'), false, `${tool}: ${error}`);
  }
  assert.equal(saved.length, 0);
  assert.equal(unlearnablePitfallReason("must NOT have additional properties"), "schema");
  assert.equal(unlearnablePitfallReason("Unexpected && token"), undefined);

  // Switch off disables recording
  setOptimizationSettings({ autoPitfallMemory: false });
  try {
    assert.equal(await recordRecoveredPitfall(fakeMem, scope, "os__os_shell_exec", "Unexpected && token", "Replaced && with ;"), false);
    assert.equal(saved.length, 0);
  } finally {
    setOptimizationSettings({ autoPitfallMemory: true });
  }

  // Switch on records a real, reusable lesson
  assert.equal(await recordRecoveredPitfall(fakeMem, scope, "os__os_file_edit", "expectedSha256 must match", '{"expectedSha256":"ab"}'), true);
  assert.equal(saved.length, 1);
  assert.match(saved[0].body, /SHA-256 hex 64 karakter/);
});

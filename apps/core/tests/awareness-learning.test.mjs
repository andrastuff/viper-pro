import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { migrateDatabase, parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { learningCandidates, pitfallCandidates, reliability, skillCandidates } from "../src/learning/candidates.ts";
import { readLedger } from "../src/learning/ledger.ts";
import { groupHelpers, repeatedPythonHelpers } from "../src/learning/helpers.ts";
import { LEARNING_READ_TOOLS } from "../src/learning/mcp.ts";
import { workspaceBriefing } from "../src/memory/briefing.ts";
import { ProjectMemoryStore } from "../src/memory/store.ts";
import { MEMORY_READ_TOOLS } from "../src/memory/schema.ts";
import { openProDatabase } from "../src/runtime/database.ts";
import { decideProTool } from "../src/runtime/tool-policy.ts";
import { ProgressStore } from "../src/workspace/progress.ts";
import { migrateProDatabase } from "../src/workspace/schema.ts";
import { WorkspaceStore } from "../src/workspace/store.ts";
import { ensureOsConnectionForActor, ensureOsMcpServer } from "../src/runtime/provisioning.ts";
import { osServerId } from "../src/runtime/connection-scope.ts";

const scopeFor = actor => scopeFromAuthenticatedIdentity({ appId: parseId("app", "viper-pro"), actorId: parseId("actor", actor) });
let clock = 0;
const call = (runId, tool, status = "succeeded", external = false) => ({ runId, tool, status, at: ++clock, external });
const report = runId => [call(runId, "progress_update"), call(runId, "os_file_read"), call(runId, "os_file_read"),
  call(runId, "python_execute"), call(runId, "artifact_publish"), call(runId, "progress_update")];

test("learning: repeated workflows become skill candidates only from 3+ runs, most specific first", () => {
  const rows = [...report("r1"), ...report("r2"), ...report("r3"), call("r4", "os_file_read"), call("r4", "python_execute")];
  const [top, ...rest] = skillCandidates(rows);
  assert.deepEqual(top.steps, ["os_file_read", "python_execute", "artifact_publish"], "meta tools skipped, repeats collapsed");
  assert.equal(top.runs, 3);
  assert.equal(rest.length, 0, "contained shorter sequences are dropped");
  assert.deepEqual(skillCandidates(rows.filter(row => row.runId !== "r3")), [], "two runs are not enough");
  const browsing = ["x1", "x2", "x3"].flatMap(r => [call(r, "os_file_read"), call(r, "os_grep"), call(r, "os_file_read"), call(r, "os_grep")]);
  assert.deepEqual(skillCandidates(browsing), [], "pure exploration is not a skill");
});

test("learning: failed-then-succeeded tools are pitfall candidates; reliability flags skills and external tools", () => {
  const rows = [
    call("a", "sandbox_exec", "failed"), call("a", "os_file_write"), call("a", "sandbox_exec"),
    call("b", "sandbox_exec", "unknown"), call("b", "sandbox_exec"),
    call("c", "skill_execute", "failed"), call("c", "skill_execute", "failed"), call("c", "skill_execute"),
    call("d", "extgmail_search", "failed", true), call("d", "extgmail_search", "failed", true), call("d", "extgmail_search", "failed", true),
    call("e", "os_grep", "rejected"),
  ];
  const pitfalls = pitfallCandidates(rows);
  assert.deepEqual(pitfalls[0], { tool: "sandbox_exec", recoveredRuns: 2, sampleRunIds: ["a", "b"] });
  assert.ok(pitfalls.some(p => p.tool === "skill_execute"));
  const flaky = reliability(rows);
  assert.deepEqual(flaky[0], { tool: "extgmail_search", calls: 3, failed: 3, failureRate: 1, external: true });
  assert.ok(flaky.some(item => item.tool === "skill_execute" && item.failed === 2));
  assert.ok(!flaky.some(item => item.tool === "os_grep"), "rejected calls are user decisions, not failures");
  const result = learningCandidates(rows, 30);
  assert.equal(result.window.runs, 5);
  assert.match(result.pitfallCandidates[0].action, /project_memory_save/);
});

test("awareness: briefing combines progress, memory and jobs and survives a failing source", async () => {
  const now = Date.parse("2026-11-23T12:00:00Z");
  const rows = [
    { project_id: "viper-pro", task_id: "shell", revision: 3, updated_at: "2026-11-23T10:00:00Z", body: { goal: "Fix shell", status: "blocked", next: ["wait"], blockers: ["claim held"] } },
    { project_id: "viper-pro", task_id: "old", revision: 1, updated_at: "2026-10-01T10:00:00Z", body: { goal: "Old work", status: "working", next: [], blockers: [] } },
    { project_id: "viper-pro", task_id: "done", revision: 5, updated_at: "2026-11-22T10:00:00Z", body: { goal: "Shipped", status: "done", next: [], blockers: [] } },
  ];
  const memory = { search: async (_q, o) => ({ total: 1, items: o.kind === "pitfall" ? [{ id: "m1", project: "viper-pro", title: "Nested powershell", updatedAt: "x" }] : [] }) };
  const jobs = { list: async () => ({ running: 1, jobs: [{ id: "j1", label: "tests", state: "running" }] }) };
  const brief = await workspaceBriefing({ progress: { recent: async () => rows, project: async () => rows }, memory, jobs, now: () => now });
  assert.deepEqual(brief.tasks.open.map(t => t.task), ["shell", "old"]);
  assert.equal(brief.tasks.open[1].stale, true);
  assert.equal(brief.tasks.recentlyDone[0].task, "done");
  assert.equal(brief.memory.pitfalls[0].title, "Nested powershell");
  assert.equal(brief.jobs.running, 1);
  assert.ok(brief.suggestions.some(s => /blocked/.test(s)) && brief.suggestions.some(s => /14 days/.test(s)) && brief.suggestions.some(s => /pitfall/.test(s)));
  const broken = await workspaceBriefing({ progress: { recent: async () => { throw new Error("db down"); }, project: async () => [] }, memory, now: () => now });
  assert.deepEqual(broken.warnings, ["progress unavailable"]);
  assert.equal(broken.memory.pitfalls.length, 1, "other sections still delivered");
});

test("awareness + ledger on real SQLite: briefing from stores, ledger read is scoped to the caller", { timeout: 60000 }, async () => {
  const base = path.resolve("artifacts"); await mkdir(base, { recursive: true });
  const root = await mkdtemp(path.join(base, "pro-aware-"));
  const db = await openProDatabase({ driver: "sqlite", directory: path.join(root, "db") });
  try {
    await migrateDatabase(db); await migrateProDatabase(db);
    const owner = scopeFor("owner-actor");
    const workspace = await new WorkspaceStore(db).personal(owner);
    const progress = new ProgressStore(db, workspace.id), memory = new ProjectMemoryStore(db, workspace.id);
    await progress.save(owner, "viper-pro", "main", 0, { goal: "Ship memory", status: "working", completed: [], next: ["review"], blockers: [], evidence: [] });
    await memory.save(owner, { project: "viper-pro", kind: "decision", title: "Memory per workspace", body: "Scoped, never global." });
    const brief = await workspaceBriefing({ progress, memory }, "viper-pro");
    assert.equal(brief.tasks.open[0].goal, "Ship memory");
    assert.equal(brief.memory.decisions[0].title, "Memory per workspace");
    assert.equal(brief.warnings, undefined);
    assert.deepEqual(await readLedger(db, owner, 30), [], "fresh ledger is empty and the query is valid on SQLite");
    assert.deepEqual(await repeatedPythonHelpers(db, owner, 30), [], "Python evidence query is valid on SQLite");
    await addHelperHistory(db, owner, 2);
    assert.deepEqual(await repeatedPythonHelpers(db, owner, 30), []);
    await addHelperHistory(db, owner, 3);
    assert.equal((await repeatedPythonHelpers(db, owner, 30))[0].runs, 3);
    assert.deepEqual(await repeatedPythonHelpers(db, scopeFor("other-actor"), 30), []);
  } finally { await db.end(); await rm(root, { recursive: true, force: true }); }
});

async function addHelperHistory(db, actor, count) {
  const { actorId, appId } = actor, scope = [actorId, appId, ""], at = Date.now() - 10_000;
  const server = osServerId(actor), writerId = "write", argsDigest = "d".repeat(64), digest = "a".repeat(64);
  await ensureOsMcpServer(db, appId, "http://127.0.0.1:1/mcp");
  const connection = await ensureOsConnectionForActor(db, actorId, appId);
  await db.query("INSERT INTO viper_engine.conversations (id,actor_id,app_id,tenant_key,created_at_ms,updated_at_ms) VALUES('helper',$1,$2,$3,$4,$4) ON CONFLICT DO NOTHING", [...scope, at]);
  for (let i = 0; i <= count; i++) {
    const id = `run-${i}`, tool = i === 0 ? "os_file_write" : "python_execute", callId = i === 0 ? writerId : `call-${i}`;
    await db.query(`INSERT INTO viper_engine.runs(id,actor_id,app_id,tenant_key,conversation_id,status,created_at_ms,updated_at_ms)
      VALUES($1,$2,$3,$4,'helper','completed',$5,$5) ON CONFLICT DO NOTHING`, [id, ...scope, at+i]);
    await db.query(`INSERT INTO viper_engine.tool_calls(run_id,id,actor_id,app_id,tenant_key,step_id,status,attempts,connection_id,server_id,tool_name,definition_version,arguments_digest,requires_approval,created_at_ms,updated_at_ms)
      VALUES($1,$2,$3,$4,$5,'step','succeeded',1,$6,$7,$8,'v1',$9,1,$10,$10) ON CONFLICT DO NOTHING`, [id, callId, ...scope, connection, server, tool, argsDigest, at+i]);
    if (i === 0) {
      const body = JSON.stringify([{ type: "json", data: { sha256: digest } }]);
      await db.query(`INSERT INTO viper_engine.messages(id,actor_id,app_id,tenant_key,conversation_id,run_id,position,role,content,tool_call_id,outcome,created_at_ms)
        VALUES('write-result',$1,$2,$3,'helper',$4,1,'tool',$5,$6,'success',$7) ON CONFLICT DO NOTHING`, [...scope, id, body, callId, at]);
    } else {
      const args = JSON.stringify({ file: "clean.py", project: "reports", revision: "b".repeat(64), expectedSha256: digest });
      await db.query(`INSERT INTO viper_engine.approvals(id,actor_id,app_id,tenant_key,run_id,tool_call_id,connection_id,server_id,tool_name,definition_version,arguments_digest,status,created_at_ms,
        updated_at_ms,expires_at_ms,decided_at_ms,consumed_at_ms,decided_by,arguments,tool_snapshot)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'v1',$10,'consumed',$11,$11,$11+1000,$11,$11,$2,$12,'{}') ON CONFLICT DO NOTHING`,
      [`approval-${i}`, ...scope, id, callId, connection, server, tool, argsDigest, at+i, args]);
    }
  }
}

test("only a stable, agent-authored helper reused in three independent runs qualifies", () => {
  const row = (run_id, overrides) => ({ run_id, project: "report", file: "clean.py", digest: "a".repeat(64),
    env_revision: "b".repeat(64), authored: 0, ...overrides });
  const rows = [row("r1", { authored: 1 }), row("r1"), row("r2"), row("r3", { env_revision: "c".repeat(64) })];
  assert.deepEqual(groupHelpers(rows), []);
  assert.deepEqual(groupHelpers([row("r1"), row("r2"), row("r3")]), []);
  const [candidate] = groupHelpers([...rows, row("r4")]);
  assert.equal(candidate.sha256, "a".repeat(64));
  assert.deepEqual(candidate.sampleRunIds, ["r1", "r2", "r4"]);
  assert.equal(candidate.runs, 3);
});

test("awareness and learning tools are read-only for the policy", () => {
  const config = { safeMode: true, requireDocker: false, workspacePython: { installPolicy: "approval" } };
  const readOnly = new Set([...MEMORY_READ_TOOLS, ...LEARNING_READ_TOOLS]);
  for (const name of ["workspace_briefing", "tool_learning_candidates"]) assert.equal(decideProTool(config, readOnly, name), "execute");
});

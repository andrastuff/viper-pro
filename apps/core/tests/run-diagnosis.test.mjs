import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Fastify from "fastify";
import { migrateDatabase, openSqliteDatabase } from "viper-engine";
import { readRunDiagnosis, registerRunDiagnosis } from "../src/usage/run-diagnosis.ts";
import { seedDiagnosisRun } from "./fixtures/run-diagnosis-ledger.mjs";

const scope = { actorId: "alice", appId: "viper", tenantId: "tenant" };
const trace = { trace: "root", status: "partial", wallMs: 900, model: [
  { startMs: 10, endMs: 80, outcome: "succeeded", inputTokens: 100, cacheReadTokens: 40 },
  { startMs: 90, endMs: 110, outcome: "failed" },
  { startMs: 120, outcome: "pending" },
], attempts: [{ startMs: 150, endMs: 550, status: "succeeded" }, { startMs: 550 }],
approvals: [{ createdMs: 120, decidedMs: 140 }, { createdMs: 140 }] };

test("diagnosis measures completed intervals and enforces run, conversation and tenant ownership", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "viper-run-diagnosis-"));
  const db = await openSqliteDatabase({ engine: path.join(dir, "engine.db"), pro: path.join(dir, "pro.db") });
  const app = Fastify();
  t.after(async () => { await app.close(); await db.end(); await rm(dir, { recursive: true, force: true }); });
  await migrateDatabase(db);
  await seedDiagnosisRun(db, trace);
  await seedDiagnosisRun(db, { ...trace, trace: "other-run", wallMs: 3000 }, ["bob", "viper", "tenant"]);
  registerRunDiagnosis(app, db, async (token) => token === "owner" ? scope : token === "other-tenant"
    ? { ...scope, tenantId: "other" } : token === "bob" ? { ...scope, actorId: "bob" } : undefined);
  const get = (id, token) => app.inject({ url: `/api/pro/runs/${id}/diagnosis`, headers: token ? { authorization: `Bearer ${token}` } : {} });
  const result = await get("root", "owner");
  assert.equal(result.statusCode, 200, result.body);
  assert.equal(result.headers["cache-control"], "private, no-store");
  assert.deepEqual(result.json(), { runId: "root", status: "partial", active: false, wallMs: 900, modelCalls: 2, modelFailures: 1,
    measuredCalls: 1, inputTokens: 100, freshInputTokens: 60, modelMs: 90, approvalCount: 1, pendingApprovals: 1,
    approvalWaitMs: 20, toolAttempts: 1, toolMs: 400, dominantMeasuredPhase: "tool", partialKind: null, unsettledSteps: [] });
  assert.equal((await get("root", "bob")).statusCode, 404);
  assert.equal((await get("root", "other-tenant")).statusCode, 404);
  assert.equal((await get("root")).statusCode, 401);
  assert.equal((await get("other-run", "owner")).statusCode, 404);
  await db.query("UPDATE viper_engine.conversations SET deleted_at_ms = 2100 WHERE id = 'root-chat'");
  assert.equal((await get("root", "owner")).statusCode, 404);
});

test("diagnosis reports running time and treats absent cache reporting as unknown", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "viper-run-diagnosis-"));
  const db = await openSqliteDatabase({ engine: path.join(dir, "engine.db"), pro: path.join(dir, "pro.db") });
  t.after(async () => { await db.end(); await rm(dir, { recursive: true, force: true }); });
  await migrateDatabase(db);
  await seedDiagnosisRun(db, { ...trace, status: "running", model: [{ startMs: 10, endMs: 80, outcome: "succeeded", inputTokens: 100 }],
    attempts: [], approvals: [] });
  const result = await readRunDiagnosis(db, scope, "root", 2500);
  assert.equal(result.active, true);
  assert.equal(result.wallMs, 1500);
  assert.equal(result.freshInputTokens, null);
  assert.equal(result.dominantMeasuredPhase, "model");
});

// Read-only diagnosis of existing 55-hop runs in an engine ledger (PLAN-KOMPAKSI §8 Fase 0, "bukti DG").
// Counts and identifiers only: no message, prompt or tool output text leaves the database.
//   node apps/core/scripts/eval/dg-ledger-diagnose.mjs <engine.db> --model haiku            all runs that called a matching model
//   node apps/core/scripts/eval/dg-ledger-diagnose.mjs <engine.db> <run-id> [<run-id> ...]  selected runs
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { gradeLedgerRun } from "./ledger-grade.mjs";
import { ledgerUsage, runContext } from "./dg-ledger-usage.mjs";

const expected = { total: 2758, code: "LDG-24M-55", hops: 55 };

function runIds(db, args) {
  const at = args.indexOf("--model");
  if (at < 0) return args;
  const pattern = "%" + String(args[at + 1] ?? "") + "%";
  return db.prepare("SELECT DISTINCT run_id AS id FROM model_calls WHERE model LIKE ? ORDER BY run_id").all(pattern).map(row => row.id);
}

function counts(rows, key) {
  return Object.fromEntries(rows.map(row => [String(row[key]), row.n]));
}

function stopReason(db, runId) {
  const rows = db.prepare("SELECT type, payload FROM run_events WHERE run_id = ? ORDER BY sequence DESC LIMIT 5").all(runId);
  for (const row of rows) {
    const payload = JSON.parse(row.payload);
    if (typeof payload.reason === "string" || typeof payload.status === "string") {
      return { type: row.type, status: payload.status ?? null, reason: payload.reason ?? null };
    }
  }
  return null;
}

function intraTurnModes(db, runId) {
  const row = db.prepare("SELECT state FROM runtime_checkpoints WHERE run_id = ?").get(runId);
  const entries = row ? JSON.parse(row.state).contextCheckpoint?.intraTurn ?? [] : [];
  return entries.reduce((modes, [, mode]) => ({ ...modes, [mode]: (modes[mode] ?? 0) + 1 }), {});
}

export function diagnoseRun(db, runId) {
  const run = db.prepare("SELECT status, effort, created_at_ms, updated_at_ms FROM runs WHERE id = ?").get(runId);
  if (!run) return { runId, error: "run not found" };
  const steps = db.prepare("SELECT count(*) AS n, max(step_index) AS last FROM run_steps WHERE run_id = ?").get(runId);
  const models = db.prepare("SELECT provider || '/' || model AS model, count(*) AS n FROM model_calls WHERE run_id = ? GROUP BY 1").all(runId);
  const outcomes = db.prepare("SELECT outcome || coalesce(':' || failure_code, '') AS outcome, count(*) AS n FROM model_calls WHERE run_id = ? GROUP BY 1").all(runId);
  const tools = db.prepare("SELECT tool_name, count(*) AS n FROM tool_calls WHERE run_id = ? GROUP BY 1 ORDER BY 2 DESC").all(runId);
  const toolStatus = db.prepare("SELECT status, count(*) AS n FROM tool_calls WHERE run_id = ? GROUP BY 1").all(runId);
  let grade;
  try { grade = gradeLedgerRun(db, runId, expected); } catch (error) { grade = { error: String(error.message) }; }
  return { runId, status: run.status, effort: run.effort, durationMs: run.updated_at_ms - run.created_at_ms,
    steps: steps.n, lastStep: steps.last, models: counts(models, "model"), modelCallOutcomes: counts(outcomes, "outcome"),
    toolCalls: counts(tools, "tool_name"), toolCallStatus: counts(toolStatus, "status"), stop: stopReason(db, runId),
    answerExact: grade.answerExact ?? null, passed: grade.passed ?? null, ...ledgerUsage(db, runId), ...runContext(db, runId),
    intraTurnModes: intraTurnModes(db, runId) };
}

const [file, ...args] = process.argv.slice(2);
assert.ok(file && args.length, "Usage: dg-ledger-diagnose.mjs <engine.db> (--model <substring> | <run-id>...)");
const db = new DatabaseSync(file, { readOnly: true });
try {
  console.log(JSON.stringify(runIds(db, args).map(id => diagnoseRun(db, id)), null, 2));
} finally { db.close(); }

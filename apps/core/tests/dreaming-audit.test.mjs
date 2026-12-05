import assert from "node:assert/strict";
import { test } from "node:test";
import { collectInstallationAudit } from "../src/dreaming/audit.ts";
import { triageAudit } from "../src/dreaming/triage.ts";

test("installation audit groups bounded structured failures without leaking diagnostic fields", async () => {
  const modelRows = [
    { id: "model-1", status: "failed", code: "timeout", secret: "private diagnostic" },
    { id: "model-2", status: "failed", code: "invalid_response" },
    ...Array.from({ length: 9 }, (_, index) => ({ id: `model-ok-${index}`, status: "succeeded" })),
  ];
  const toolRows = [{ id: "tool-1", status: "failed", restart: 1 }, { id: "tool-2", status: "succeeded", restart: 0 }];
  const followupRows = [{ id: "followup-1", status: "failed", secret: "private prompt" }];
  const queries = [];
  const db = { dialect: "sqlite", query: async (sql, values) => {
    queries.push({ sql, values });
    const rows = sql.includes("model_calls") ? modelRows : sql.includes("tool_calls") ? toolRows : followupRows;
    return { rows, rowCount: rows.length };
  } };
  const report = await collectInstallationAudit(db, "fixture-app", Date.parse("2026-11-28T00:00:00Z"), "1.2.3");
  const byKind = Object.fromEntries(report.findings.map(item => [item.kind, item]));
  assert.deepEqual([byKind.provider.count, byKind.model.count, byKind.tool.count, byKind.restart.count, byKind.followup.count], [1, 1, 1, 1, 1]);
  assert.equal(byKind.model.total, 11);
  assert.equal(byKind.model.sufficientSample, true);
  assert.equal(byKind.restart.sufficientSample, false);
  assert.deepEqual(byKind.restart.evidence, ["tool-1"]);
  assert.equal(queries.length, 3);
  assert.ok(queries.every(query => query.values[0] === "fixture-app"));
  assert.doesNotMatch(JSON.stringify(report), /private diagnostic|private prompt/);
  assert.match(report.limitations, /Restart outcomes/);
  const candidates = triageAudit(report.findings);
  assert.equal(candidates.length, 5);
  assert.ok(candidates.every(candidate => candidate.status === "needs_reproduction"));
  assert.doesNotMatch(JSON.stringify(candidates), /private diagnostic|private prompt/);
  assert.deepEqual(triageAudit([{ ...byKind.model, count: 0 }]), []);
});

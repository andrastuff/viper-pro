// Benchmark runner for PLAN-PENINGKATAN-VIPER-V2 Tahap 0 (baseline) and Tahap 4 (after). Usage (from apps/core):
//   node --env-file=../../.env scripts/eval/benchmark.mjs --suite python,ts --runs 5 --label baseline [--effort medium]
// Every run: fresh fixture in the OS temp dir, its own conversation, approvals inside that folder (or pytest/tsc) accepted and
// everything else rejected, graded from outside the session. Usage comes from viper_engine.model_calls (provider-reported),
// prompt-prefix breaks from core.log. Report: artifacts/evals/benchmark-<label>-<stamp>.json + a markdown table on stdout.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { openEvalDb } from "./eval-db.mjs";
import { BENCH_TASKS } from "./benchmark-tasks.mjs";
import { summarize, succeeded, countSameRevisionRereads } from "./benchmark-metrics.mjs";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) =>
  value.startsWith("--") ? [...pairs, [value.slice(2), all[index + 1]]] : pairs, []));
const base = args.base ?? "http://127.0.0.1:4400";
const token = process.env.VIPER_API_TOKEN;
if (!token) { console.error("Set VIPER_API_TOKEN in the root .env."); process.exit(1); }
const suites = (args.suite ?? "python,ts").split(",");
const runs = Number(args.runs ?? 5);
const label = args.label ?? "baseline";
const DEADLINE_MS = Number(args.deadlineMin ?? 15) * 60_000;
const TERMINAL = new Set(["completed", "partial", "failed", "cancelled"]);
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
const coreLog = path.resolve("../../.viper/logs/core.log");

async function api(method, url, body, extra = {}) {
  const response = await fetch(base + url, { method, headers: { ...headers, ...extra }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${url} -> ${response.status} ${JSON.stringify(json).slice(0, 200)}`);
  return json;
}

/** Inside the run folder, or a test/typecheck command: accept. Anything else is outside the benchmark: reject. */
async function handleApprovals(run, dir) {
  const inside = [dir, dir.replace(/\\/g, "/"), dir.replace(/\\/g, "\\\\")];
  let rejected = 0;
  for (const approval of run.pendingApprovals ?? []) {
    // The command and paths are in `arguments`; `proposal` only carries the tool ref and an arguments digest.
    const text = JSON.stringify({ tool: approval.proposal?.tool?.name, arguments: approval.arguments });
    const ok = inside.some((p) => text.includes(p)) || /\b(pytest|tsc)\b/.test(text);
    if (!ok) rejected++;
    await api("POST", `/api/v1/approvals/${approval.approvalId}/decision`,
      { expectedRevision: approval.revision, proposal: approval.proposal, decision: ok ? "accept" : "reject" }).catch(() => undefined);
  }
  return rejected;
}

async function waitForRun(runId, dir) {
  const deadline = Date.now() + DEADLINE_MS; let rejected = 0;
  for (;;) {
    const run = await api("GET", `/api/v1/runs/${runId}`);
    rejected += await handleApprovals(run, dir);
    if (TERMINAL.has(run.status) || run.status === "waiting_for_input") return { status: run.status, rejected };
    if (Date.now() > deadline) {
      await api("POST", `/api/v1/runs/${runId}/cancel`, {}).catch(() => undefined);
      return { status: "timeout", rejected };
    }
    await sleep(1500);
  }
}

export async function usage(db, runId) {
  const { rows } = await db.query(`SELECT count(*) AS calls,
      CASE WHEN count(input_tokens)=count(*) THEN sum(input_tokens) END AS input,
      CASE WHEN count(output_tokens)=count(*) THEN sum(output_tokens) END AS output,
      CASE WHEN count(cache_read_tokens)=count(*) THEN sum(cache_read_tokens) END AS cache_read,
      CASE WHEN count(cache_write_tokens)=count(*) THEN sum(cache_write_tokens) END AS cache_write, max(input_tokens) AS max_input
    FROM viper_engine.model_calls WHERE run_id = $1`, [runId]);
  const row = rows[0] ?? {}; const n = (v) => v == null ? null : Number(v);
  return { calls: n(row.calls), input: n(row.input), output: n(row.output), cacheRead: n(row.cache_read), cacheWrite: n(row.cache_write), maxInput: n(row.max_input) };
}

/** Tool calls of the run from the engine ledger (the conversation API pages at 100 messages). */
export async function toolStats(db, runId) {
  const { rows } = await db.query("SELECT tool_calls FROM viper_engine.messages WHERE run_id = $1 AND role = 'assistant' AND tool_calls IS NOT NULL ORDER BY position", [runId]);
  const calls = rows.flatMap((row) => {
    const items = typeof row.tool_calls === "string" ? JSON.parse(row.tool_calls) : row.tool_calls;
    return Array.isArray(items) ? items.map(item => ({ id: item.id, name: String(item.name ?? "").split("__").pop(), path: item.arguments?.path })) : [];
  });
  const reads = calls.filter((c) => c.name === "os_file_read" && c.path);
  const readIds = new Set(reads.map(c => c.id));
  const results = await db.query("SELECT tool_call_id, outcome, content FROM viper_engine.messages WHERE run_id = $1 AND role = 'tool'", [runId]);
  return { toolCalls: calls.length, fileReads: reads.length, rereads: reads.length - new Set(reads.map(c => String(c.path))).size,
    sameRevisionRereads: countSameRevisionRereads(results.rows.filter(row => row.outcome === "success" && readIds.has(row.tool_call_id))),
    diagnosticResults: results.rows.filter(row => JSON.stringify(row.content).includes("semanticDiagnostics")).length };
}

/** Wall time of the run as the engine recorded it (created -> last update). */
export async function runSeconds(db, runId) {
  if (db.dialect === "sqlite") {
    const { rows } = await db.query("SELECT (updated_at_ms - created_at_ms) / 1000.0 AS s FROM viper_engine.runs WHERE id = $1", [runId]);
    return Math.round(Number(rows[0]?.s ?? 0));
  }
  const { rows } = await db.query("SELECT extract(epoch from (updated_at - created_at)) AS s FROM viper_engine.runs WHERE id = $1", [runId]);
  return Math.round(Number(rows[0]?.s ?? 0));
}

export async function prefixBreaks(runId) {
  const log = await fs.readFile(coreLog, "utf8").catch(() => "");
  return log.split("\n").filter((line) => line.includes("viper_prompt_prefix_break") && line.includes(runId)).length;
}

async function runOnce(db, task, index, root) {
  const dir = path.join(root, `${task.id}-${index}`); const gradeDir = path.join(root, `.grade-${task.id}-${index}`);
  await fs.mkdir(dir, { recursive: true }); await fs.mkdir(gradeDir, { recursive: true }); await task.setup(dir);
  const started = Date.now();
  const conversation = await api("POST", "/api/v1/conversations", { title: `bench ${label} ${task.id} #${index}` });
  const accepted = await api("POST", `/api/v1/conversations/${conversation.conversationId}/runs`,
    { input: { content: [{ type: "text", text: task.prompt(dir) }] }, ...(args.effort ? { options: { effort: args.effort } } : {}) },
    { "Idempotency-Key": `bench-${stamp}-${task.id}-${index}` });
  const outcome = await waitForRun(accepted.runId, dir);
  const seconds = Math.round((Date.now() - started) / 1000);
  const terminal = await db.query("SELECT payload FROM viper_engine.run_events WHERE run_id = $1 AND type IN ('run.partial', 'run.failed') ORDER BY sequence DESC LIMIT 1", [accepted.runId]);
  const rawPayload = terminal.rows[0]?.payload;
  const reason = (typeof rawPayload === "string" ? JSON.parse(rawPayload) : rawPayload)?.reason;
  return { suite: task.id, n: index, runId: accepted.runId, conversationId: conversation.conversationId, status: outcome.status, seconds,
    ...(reason ? { reason } : {}),
    rejectedApprovals: outcome.rejected, grade: await task.grade(dir, gradeDir), usage: await usage(db, accepted.runId),
    ...await toolStats(db, accepted.runId), prefixBreaks: await prefixBreaks(accepted.runId) };
}

const db = await openEvalDb();
const model = (await api("GET", "/api/v1/models")).current;
const root = path.join(os.tmpdir(), `viper-bench-${label}-${stamp}`);
const report = { label, at: new Date().toISOString(), model, runsPerSuite: runs, suites: {} };
try {
  for (const suite of suites) {
    const task = BENCH_TASKS[suite]; const results = [];
    for (let index = 1; index <= runs; index++) {
      const result = await runOnce(db, task, index, root).catch((error) => ({ suite, n: index, status: "error", error: String(error).slice(0, 300),
        seconds: null, grade: { pass: false }, usage: { calls: null, input: null, output: null, cacheRead: null, cacheWrite: null }, toolCalls: null, rereads: null, prefixBreaks: null }));
      results.push(result);
      console.log(`${succeeded(result) ? "PASS" : "FAIL"} ${suite} #${index} status=${result.status} fixture=${result.grade.pass ? "pass" : "fail"} ${result.seconds}s calls=${result.usage.calls} `
        + `in=${result.usage.input} out=${result.usage.output} read=${result.usage.cacheRead} write=${result.usage.cacheWrite} `
        + `tools=${result.toolCalls} rereads=${result.rereads} breaks=${result.prefixBreaks} ${result.reason ?? result.grade.note ?? result.error ?? ""}`);
    }
    report.suites[suite] = { summary: summarize(results), results };
  }
} finally { await db.end(); }
const out = path.resolve("../../artifacts/evals", `benchmark-${label}-${stamp}.json`);
await fs.mkdir(path.dirname(out), { recursive: true }); await fs.writeFile(out, JSON.stringify(report, null, 2));
for (const [suite, { summary }] of Object.entries(report.suites)) console.log(`== ${suite}: ${JSON.stringify(summary)}`);
console.log("report:", out, "\nfixtures:", root);

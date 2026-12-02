// Benchmark runner for PLAN-PENINGKATAN-VIPER-V2 Tahap 0 (baseline) and Tahap 4 (after). Usage (from apps/core):
//   node --env-file=../../.env scripts/eval/benchmark.mjs --suite python,ts --runs 5 --label baseline [--effort medium]
// Every run: fresh fixture in the OS temp dir, its own conversation, approvals inside that folder (or pytest/tsc) accepted and
// everything else rejected, graded from outside the session. Usage comes from viper_engine.model_calls (provider-reported),
// prompt-prefix breaks from core.log. Report: artifacts/evals/benchmark-<label>-<stamp>.json + a markdown table on stdout.
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import { BENCH_TASKS } from "./benchmark-tasks.mjs";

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
  const { rows } = await db.query(`SELECT count(*) AS calls, sum(input_tokens) AS input, sum(output_tokens) AS output,
      sum(cache_read_tokens) AS cache_read, sum(cache_write_tokens) AS cache_write, max(input_tokens) AS max_input
    FROM viper_engine.model_calls WHERE run_id = $1`, [runId]);
  const row = rows[0] ?? {}; const n = (v) => Number(v ?? 0);
  return { calls: n(row.calls), input: n(row.input), output: n(row.output), cacheRead: n(row.cache_read), cacheWrite: n(row.cache_write), maxInput: n(row.max_input) };
}

/** Tool calls of the run from the engine ledger (the conversation API pages at 100 messages). */
export async function toolStats(db, runId) {
  const { rows } = await db.query("SELECT tool_calls FROM viper_engine.messages WHERE run_id = $1 AND role = 'assistant' AND tool_calls IS NOT NULL ORDER BY position", [runId]);
  const calls = rows.flatMap((row) => {
    const items = typeof row.tool_calls === "string" ? JSON.parse(row.tool_calls) : row.tool_calls;
    return Array.isArray(items) ? items.map(item => ({ name: String(item.name ?? "").split("__").pop(), path: item.arguments?.path })) : [];
  });
  const reads = calls.filter((c) => c.name === "os_file_read" && c.path).map((c) => String(c.path));
  const diagnosticResults = await db.query("SELECT count(*) AS n FROM viper_engine.messages WHERE run_id = $1 AND role = 'tool' AND content::text LIKE '%semanticDiagnostics%'", [runId]);
  return { toolCalls: calls.length, fileReads: reads.length, rereads: reads.length - new Set(reads).size,
    diagnosticResults: Number(diagnosticResults.rows[0]?.n ?? 0) };
}

/** Wall time of the run as the engine recorded it (created -> last update). */
export async function runSeconds(db, runId) {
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
  return { suite: task.id, n: index, runId: accepted.runId, conversationId: conversation.conversationId, status: outcome.status, seconds,
    rejectedApprovals: outcome.rejected, grade: await task.grade(dir, gradeDir), usage: await usage(db, accepted.runId),
    ...await toolStats(db, accepted.runId), prefixBreaks: await prefixBreaks(accepted.runId) };
}

export const median = (values) => { const s = [...values].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export function summarize(results) {
  const metric = (pick) => { const v = results.map(pick); return { min: Math.min(...v), median: median(v), max: Math.max(...v) }; };
  const ok = results.filter((r) => r.grade.pass);
  return { runs: results.length, passed: ok.length, seconds: metric((r) => r.seconds), calls: metric((r) => r.usage.calls),
    input: metric((r) => r.usage.input), output: metric((r) => r.usage.output), cacheRead: metric((r) => r.usage.cacheRead),
    cacheWrite: metric((r) => r.usage.cacheWrite), toolCalls: metric((r) => r.toolCalls), rereads: metric((r) => r.rereads),
    prefixBreaks: metric((r) => r.prefixBreaks),
    inputPerSuccess: ok.length ? Math.round(results.reduce((s, r) => s + r.usage.input, 0) / ok.length) : null };
}

const db = new pg.Pool({ host: process.env.VIPER_DB_HOST, port: Number(process.env.VIPER_DB_PORT ?? 5432), database: process.env.VIPER_DB_NAME,
  user: process.env.VIPER_DB_USER, password: process.env.VIPER_DB_PASSWORD, ssl: process.env.VIPER_DB_SSL === "true" ? { rejectUnauthorized: false } : false });
const model = (await api("GET", "/api/v1/models")).current;
const root = path.join(os.tmpdir(), `viper-bench-${label}-${stamp}`);
const report = { label, at: new Date().toISOString(), model, runsPerSuite: runs, suites: {} };
try {
  for (const suite of suites) {
    const task = BENCH_TASKS[suite]; const results = [];
    for (let index = 1; index <= runs; index++) {
      const result = await runOnce(db, task, index, root).catch((error) => ({ suite, n: index, status: "error", error: String(error).slice(0, 300),
        seconds: 0, grade: { pass: false }, usage: { calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, toolCalls: 0, rereads: 0, prefixBreaks: 0 }));
      results.push(result);
      console.log(`${result.grade.pass ? "PASS" : "FAIL"} ${suite} #${index} ${result.status} ${result.seconds}s calls=${result.usage.calls} `
        + `in=${result.usage.input} out=${result.usage.output} read=${result.usage.cacheRead} write=${result.usage.cacheWrite} `
        + `tools=${result.toolCalls} rereads=${result.rereads} breaks=${result.prefixBreaks} ${result.grade.note ?? result.error ?? ""}`);
    }
    report.suites[suite] = { summary: summarize(results), results };
  }
} finally { await db.end(); }
const out = path.resolve("../../artifacts/evals", `benchmark-${label}-${stamp}.json`);
await fs.mkdir(path.dirname(out), { recursive: true }); await fs.writeFile(out, JSON.stringify(report, null, 2));
for (const [suite, { summary }] of Object.entries(report.suites)) console.log(`== ${suite}: ${JSON.stringify(summary)}`);
console.log("report:", out, "\nfixtures:", root);

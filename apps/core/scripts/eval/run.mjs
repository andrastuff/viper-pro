// Agent eval runner (PLAN 12.11). Usage (from apps/core): node --env-file=../../.env scripts/eval/run.mjs [--label baseline] [--only id,id]
// [--effort low|medium|high] [--base http://127.0.0.1:4400] [--token dev]. Needs a running Pro. Approvals are accepted
// automatically: every task only touches its own folder under artifacts/evals/. Metrics come from the engine database.
import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { TASKS } from "./tasks.mjs";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) =>
  value.startsWith("--") ? [...pairs, [value.slice(2), all[index + 1]]] : pairs, []));
const base = args.base ?? "http://127.0.0.1:4400";
// API token for this machine's agents and scripts: VIPER_API_TOKEN in the root .env (npm run account -- token create <name>).
const token = args.token ?? process.env.VIPER_API_TOKEN;
if (!token) { console.error("Set VIPER_API_TOKEN in the root .env (npm run account -- token create eval) or pass --token."); process.exit(1); }
const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
const label = args.label ?? `eval-${new Date().toISOString().replace(/[:.]/g, "-")}`;
const only = args.only ? new Set(args.only.split(",")) : undefined;
const TERMINAL = new Set(["completed", "partial", "failed", "cancelled"]);
const TIMEOUT_MS = 10 * 60_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(method, url, body, extra = {}) {
  const response = await fetch(base + url, { method, headers: { ...headers, ...extra }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${url} -> ${response.status} ${JSON.stringify(json).slice(0, 200)}`);
  return json;
}

/** Accepts pending approvals and answers questions so a task never waits on a human. */
async function unblock(run) {
  for (const approval of run.pendingApprovals ?? []) {
    await api("POST", `/api/v1/approvals/${approval.approvalId}/decision`,
      { expectedRevision: approval.revision, proposal: approval.proposal, decision: "accept" }).catch(() => undefined);
  }
  if (run.status === "waiting_for_input") {
    await api("POST", `/api/v1/runs/${run.runId}/inputs`, { inputId: `eval-${Date.now()}`, expectedRevision: run.revision,
      input: { content: [{ type: "text", text: "Lanjutkan dengan pilihan terbaik tanpa bertanya lagi." }] } }).catch(() => undefined);
  }
}

async function finish(runId) {
  const deadline = Date.now() + TIMEOUT_MS;
  for (;;) {
    const run = await api("GET", `/api/v1/runs/${runId}`);
    if (TERMINAL.has(run.status)) return run;
    if (Date.now() > deadline) { await api("POST", `/api/v1/runs/${runId}/cancel`, {}).catch(() => undefined); return { ...run, status: "timeout" }; }
    await unblock(run);
    await sleep(2000);
  }
}

function answerOf(conversation) {
  const last = [...conversation.messages].reverse().find((m) => m.role === "assistant" && !(m.toolCalls?.length));
  return (last?.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
}

async function metrics(db, runId) {
  if (!db) return {};
  const model = await db.query(`SELECT count(*)::int calls, coalesce(sum(input_tokens),0)::bigint input, coalesce(sum(output_tokens),0)::bigint output,
    count(*) FILTER (WHERE outcome <> 'succeeded')::int failed FROM viper_engine.model_calls WHERE run_id = $1`, [runId]);
  const tools = await db.query(`SELECT count(*) FILTER (WHERE type = 'tool.started')::int started, count(*) FILTER (WHERE type = 'tool.failed')::int failed
    FROM viper_engine.run_events WHERE run_id = $1`, [runId]);
  const rejected = await db.query(`SELECT count(*)::int n FROM viper_engine.tool_calls WHERE run_id = $1 AND status = 'rejected'`, [runId]);
  const m = model.rows[0]; const t = tools.rows[0];
  return { modelCalls: m.calls, failedModelCalls: m.failed, inputTokens: Number(m.input), outputTokens: Number(m.output),
    toolCalls: t.started, failedTools: t.failed, rejectedCalls: rejected.rows[0].n };
}

async function runTask(task, root, db) {
  const dir = path.resolve(root, task.id); await fs.mkdir(dir, { recursive: true }); await task.setup(dir);
  const started = Date.now();
  try {
    const conversation = await api("POST", "/api/v1/conversations", { title: `eval ${task.id}` });
    const accepted = await api("POST", `/api/v1/conversations/${conversation.conversationId}/runs`,
      { input: { content: [{ type: "text", text: task.prompt(dir) }] }, options: { effort: args.effort ?? "medium" } },
      { "Idempotency-Key": `eval-${label}-${task.id}` });
    const run = await finish(accepted.runId);
    const answer = answerOf(await api("GET", `/api/v1/conversations/${conversation.conversationId}?limit=100`));
    const passed = run.status === "completed" && await task.check(dir, answer);
    return { id: task.id, area: task.area, passed, status: run.status, durationMs: Date.now() - started,
      ...(await metrics(db, accepted.runId)), runId: accepted.runId, answer: answer.slice(0, 300) };
  } catch (error) {
    return { id: task.id, area: task.area, passed: false, status: "error", durationMs: Date.now() - started, error: String(error).slice(0, 300) };
  }
}

async function database() {
  if (!process.env.VIPER_DB_NAME) return undefined;
  const pg = createRequire(import.meta.url)("pg");
  const client = new pg.Client({ host: process.env.VIPER_DB_HOST, port: Number(process.env.VIPER_DB_PORT), database: process.env.VIPER_DB_NAME,
    user: process.env.VIPER_DB_USER, password: process.env.VIPER_DB_PASSWORD });
  await client.connect(); return client;
}

const root = path.resolve(process.env.VIPER_PRO_WORKSPACE_ROOT?.trim() || ".", "artifacts", "evals", label); // app root, not cwd
await fs.mkdir(root, { recursive: true });
const db = await database();
const results = [];
for (const task of TASKS.filter((t) => !only || only.has(t.id))) {
  const result = await runTask(task, root, db); results.push(result);
  console.log(`${result.passed ? "PASS" : "FAIL"} ${task.id.padEnd(12)} ${result.status.padEnd(9)} model=${result.modelCalls ?? "-"} tools=${result.toolCalls ?? "-"} failedTools=${result.failedTools ?? "-"} tokens=${result.inputTokens ?? "-"} ${Math.round(result.durationMs / 1000)}s`);
}
await db?.end();
const sum = (key) => results.reduce((total, r) => total + (r[key] ?? 0), 0);
const summary = { label, at: new Date().toISOString(), effort: args.effort ?? "medium", tasks: results.length,
  passed: results.filter((r) => r.passed).length, modelCalls: sum("modelCalls"), toolCalls: sum("toolCalls"), failedTools: sum("failedTools"),
  rejectedCalls: sum("rejectedCalls"), inputTokens: sum("inputTokens"), outputTokens: sum("outputTokens"), durationMs: sum("durationMs") };
await fs.writeFile(path.join(root, "report.json"), JSON.stringify({ summary, results }, null, 2));
console.log(JSON.stringify(summary));

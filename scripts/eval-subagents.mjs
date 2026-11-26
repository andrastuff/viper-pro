// Eval: the same tasks with and without sub-agents (PLAN-SUBAGENTS §12). Runs against a running Viper Pro core with
// sub-agents on (VIPER_SUB_AGENTS=on) and costs model tokens.
//   node --env-file=.env scripts/eval-subagents.mjs [--repeat 1] [--only layout|sub-agents|review]
// Uses VIPER_API_TOKEN for the API and the VIPER_DB_* settings (PostgreSQL) to count tokens of a run and its sub-agents.
import pg from "../apps/core/node_modules/pg/lib/index.js";

const BASE = process.env.VIPER_EVAL_URL ?? "http://127.0.0.1:4400";
const TOKEN = process.env.VIPER_API_TOKEN;
if (!TOKEN) throw new Error("VIPER_API_TOKEN is required");
const repeat = Number(process.argv[process.argv.indexOf("--repeat") + 1]) || 1;
const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : undefined;
const MODES = {
  team: "auto",
  solo: "off",
};
const TASKS = [
  { id: "layout", text: "Jelaskan struktur folder apps/core/src dan apps/ui/src: folder utama dan fungsinya masing-masing, singkat.",
    expect: [/agents/i, /runtime/i, /components/i] },
  { id: "sub-agents", text: "Temukan di mana VIPER_SUB_AGENTS dibaca di apps/core/src dan jelaskan efeknya; lalu sebutkan profil sub-agent bawaan beserta tier-nya.",
    expect: [/run-model/i, /explorer/i, /reviewer/i] },
  { id: "review", text: "Review scripts/start.mjs dan scripts/service.mjs: maksimal 3 risiko nyata per file, dengan file:line.",
    expect: [/start\.mjs:\d+/i, /service\.mjs:\d+/i] },
];

async function api(method, path, body, headers = {}, attempt = 1) {
  // Runs are durable: when core restarts mid-eval (another agent, a deploy), a GET waits for it instead of aborting.
  const response = await fetch(BASE + path, { method, headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000) }).catch(async (error) => {
    if (method !== "GET" || attempt >= 36) throw error;
    await new Promise((resolve) => setTimeout(resolve, 5000));
    return null;
  });
  if (response === null) return api(method, path, body, headers, attempt + 1);
  const json = await response.json().catch(() => ({}));
  // A GET is safe to repeat: an occasional 5xx must not throw away a 10-minute comparison.
  if (response.status >= 500 && method === "GET" && attempt < 4) return api(method, path, body, headers, attempt + 1);
  if (!response.ok) throw new Error(`${method} ${path} -> ${response.status}`);
  return json;
}

async function runOnce(db, task, mode) {
  const started = Date.now();
  const conversation = await api("POST", "/api/v1/conversations", { title: `eval ${task.id} ${mode}` });
  const run = await api("POST", `/api/v1/conversations/${conversation.conversationId}/runs`,
    { input: { content: [{ type: "text", text: task.text }] }, options: { delegation: MODES[mode] } },
    { "Idempotency-Key": `eval-${Date.now()}-${mode}` });
  let status = "queued";
  while (!["completed", "partial", "failed", "cancelled"].includes(status) && Date.now() - started < 20 * 60000) {
    await new Promise((resolve) => setTimeout(resolve, 5000));
    status = (await api("GET", `/api/v1/runs/${run.runId}`)).status;
  }
  const history = await api("GET", `/api/v1/conversations/${conversation.conversationId}`);
  const answer = JSON.stringify(history.messages.filter((m) => m.role === "assistant").at(-1)?.content ?? []);
  const usage = (await db.query(`SELECT count(DISTINCT r.id) - 1 AS agents, coalesce(sum(m.total_tokens), 0) AS tokens
    FROM viper_engine.runs r LEFT JOIN viper_engine.model_calls m ON m.run_id = r.id WHERE r.id = $1 OR r.parent_run_id = $1`, [run.runId])).rows[0];
  return { task: task.id, mode, status, seconds: Math.round((Date.now() - started) / 1000), tokens: Number(usage.tokens),
    agents: Number(usage.agents), hits: task.expect.filter((re) => re.test(answer)).length, of: task.expect.length };
}

const db = new pg.Client({ host: process.env.VIPER_DB_HOST, port: Number(process.env.VIPER_DB_PORT ?? 5432), user: process.env.VIPER_DB_USER,
  password: process.env.VIPER_DB_PASSWORD, database: process.env.VIPER_DB_NAME });
await db.connect();
const results = [];
try {
  for (let round = 0; round < repeat; round += 1) {
    for (const task of TASKS.filter((item) => !only || item.id === only)) {
      // Avoid competing for the same worker slots. Alternate which mode runs first between rounds.
      for (const mode of round % 2 === 0 ? ["solo", "team"] : ["team", "solo"]) results.push(await runOnce(db, task, mode));
      for (const row of results.slice(-2)) console.log(JSON.stringify(row));
    }
  }
} finally { await db.end(); }
for (const mode of ["team", "solo"]) {
  const rows = results.filter((row) => row.mode === mode);
  const sum = (key) => rows.reduce((total, row) => total + row[key], 0);
  console.log(`${mode}: completed ${rows.filter((r) => r.status === "completed").length}/${rows.length}, checks ${sum("hits")}/${sum("of")}, `
    + `${sum("seconds")}s, ${sum("tokens")} tokens, ${sum("agents")} sub-agents`);
}

// A/B of the system prompt: run the same tasks with the prompt currently active (VIPER_PROMPT) and record
// status, time, input/total tokens, tool calls and simple correctness checks. Costs model tokens.
//   node --env-file=.env scripts/eval-prompt.mjs <label>        -> writes .viper/eval/prompt-<label>.json
//   node scripts/eval-prompt.mjs --compare v1 v2                  -> prints the comparison table
import fs from "node:fs";
import pg from "../apps/core/node_modules/pg/lib/index.js";

const BASE = process.env.VIPER_EVAL_URL ?? "http://127.0.0.1:4400";
const OUT = ".viper/eval";
const TASKS = [
  { id: "sapaan", text: "Halo! Kamu siapa dan bisa bantu apa saja? Jawab singkat.", expect: [/viper/i] },
  { id: "python", text: "Pakai Python, hitung rata-rata, median dan standar deviasi dari 12, 7, 19, 3, 25, 8, 14. Tampilkan angkanya.", expect: [/12[.,]57/, /\b12\b/, /7[.,]\d/] },
  { id: "kode", text: "Di scripts/start.mjs, fungsi apa yang meluncurkan proses core dan UI, dan apa yang terjadi saat proses itu crash? Sebut file:line.", expect: [/launch/i, /start\.mjs:\d+/i, /crash|onExit/i] },
  { id: "proses", text: "Berapa total RAM dan berapa yang terpakai di mesin ini sekarang?", expect: [/GB|MB/i] },
  { id: "riwayat", text: "Apa saja percakapan terakhir saya? Sebutkan 3 judul terakhir saja.", expect: [/eval|uji|sub-agent/i] },
];

async function api(token, method, path, body, headers = {}) {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(BASE + path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...headers },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30000) }).catch(() => null);
    if (response?.ok) return response.json();
    if (method !== "GET" || attempt >= 36) throw new Error(`${method} ${path} -> ${response?.status ?? "unreachable"}`);
    await new Promise((resolve) => setTimeout(resolve, 5000)); // core restarting: runs are durable, wait
  }
}

async function runTask(db, token, task) {
  const started = Date.now();
  const conversation = await api(token, "POST", "/api/v1/conversations", { title: `prompt-eval ${task.id}` });
  const run = await api(token, "POST", `/api/v1/conversations/${conversation.conversationId}/runs`,
    { input: { content: [{ type: "text", text: task.text }] } }, { "Idempotency-Key": `prompt-${Date.now()}-${task.id}` });
  let status = "queued";
  while (!["completed", "partial", "failed", "cancelled", "waiting_for_approval", "waiting_for_input"].includes(status) && Date.now() - started < 10 * 60000) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    status = (await api(token, "GET", `/api/v1/runs/${run.runId}`)).status;
  }
  const history = await api(token, "GET", `/api/v1/conversations/${conversation.conversationId}`);
  const answer = JSON.stringify(history.messages.filter((m) => m.role === "assistant").at(-1)?.content ?? []);
  const usage = (await db.query(`SELECT count(*) AS calls, coalesce(sum(input_tokens), 0) AS input, coalesce(sum(total_tokens), 0) AS total
    FROM viper_engine.model_calls WHERE run_id = $1`, [run.runId])).rows[0];
  const tools = (await db.query("SELECT count(*) AS n FROM viper_engine.tool_calls WHERE run_id = $1", [run.runId])).rows[0];
  return { task: task.id, status, seconds: Math.round((Date.now() - started) / 1000), modelCalls: Number(usage.calls),
    inputTokens: Number(usage.input), totalTokens: Number(usage.total), toolCalls: Number(tools.n),
    checks: `${task.expect.filter((re) => re.test(answer)).length}/${task.expect.length}` };
}

async function measure(label) {
  const token = process.env.VIPER_API_TOKEN;
  if (!token) throw new Error("VIPER_API_TOKEN is required");
  const db = new pg.Client({ host: process.env.VIPER_DB_HOST, port: Number(process.env.VIPER_DB_PORT ?? 5432), user: process.env.VIPER_DB_USER,
    password: process.env.VIPER_DB_PASSWORD, database: process.env.VIPER_DB_NAME });
  await db.connect();
  const rows = [];
  try { for (const task of TASKS) { rows.push(await runTask(db, token, task)); console.log(JSON.stringify(rows.at(-1))); } }
  finally { await db.end(); }
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(`${OUT}/prompt-${label}.json`, JSON.stringify(rows, null, 2));
}

function compare(a, b) {
  const load = (label) => JSON.parse(fs.readFileSync(`${OUT}/prompt-${label}.json`, "utf8"));
  const left = load(a), right = load(b);
  console.table(left.map((row) => {
    const other = right.find((item) => item.task === row.task) ?? {};
    return { tugas: row.task, [`${a} status`]: row.status, [`${b} status`]: other.status, [`${a} cek`]: row.checks, [`${b} cek`]: other.checks,
      [`${a} input`]: row.inputTokens, [`${b} input`]: other.inputTokens, [`${a} dtk`]: row.seconds, [`${b} dtk`]: other.seconds,
      [`${a} tool`]: row.toolCalls, [`${b} tool`]: other.toolCalls };
  }));
  const sum = (rows, key) => rows.reduce((total, row) => total + (row[key] ?? 0), 0);
  for (const [label, rows] of [[a, left], [b, right]]) console.log(`${label}: input ${sum(rows, "inputTokens")} token, total ${sum(rows, "totalTokens")}, ${sum(rows, "seconds")} dtk`);
}

if (process.argv[2] === "--compare") compare(process.argv[3], process.argv[4]);
else await measure(process.argv[2] ?? "run");

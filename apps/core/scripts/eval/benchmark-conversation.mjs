// Long-conversation cache baseline. Run from apps/core with the root env file loaded.
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import pg from "pg";

const token = process.env.VIPER_API_TOKEN;
if (!token) throw new Error("VIPER_API_TOKEN is required");
const runs = Number(process.argv[2] ?? 5);
if (!Number.isInteger(runs) || runs < 1 || runs > 10) throw new Error("Use 1 to 10 conversations");
const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
const db = new pg.Pool({ host: process.env.VIPER_DB_HOST, port: Number(process.env.VIPER_DB_PORT ?? 5432),
  database: process.env.VIPER_DB_NAME, user: process.env.VIPER_DB_USER, password: process.env.VIPER_DB_PASSWORD,
  ssl: process.env.VIPER_DB_SSL === "true" ? { rejectUnauthorized: false } : false });
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function api(method, url, body, extra = {}) {
  const response = await fetch(`http://127.0.0.1:4400${url}`, { method, headers: { ...headers, ...extra },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = await response.json();
  if (!response.ok) throw new Error(`API ${method} ${url}: ${response.status}`);
  return data;
}

async function follow(runId) {
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const snapshot = await api("GET", `/api/v1/runs/${runId}`);
    if (["completed", "failed", "partial", "cancelled", "waiting_for_approval", "waiting_for_input"].includes(snapshot.status)) return snapshot;
    await wait(1500);
  }
  await api("POST", `/api/v1/runs/${runId}/cancel`, {});
  throw new Error("Run timed out");
}

async function usage(runId) {
  const { rows } = await db.query(`SELECT count(*) AS calls, sum(input_tokens) AS input, sum(output_tokens) AS output,
    sum(cache_read_tokens) AS cache_read, sum(cache_write_tokens) AS cache_write
    FROM viper_engine.model_calls WHERE run_id = $1 AND usage_source = 'provider'`, [runId]);
  return rows[0];
}

async function conversation(index) {
  const chat = await api("POST", "/api/v1/conversations", { title: `cache baseline ${index}` });
  const marker = `KODE-${randomUUID().slice(0, 8)}`;
  const turns = [];
  for (let turn = 1; turn <= 11; turn++) {
    const text = turn === 1 ? `Ingat kode proyek berikut untuk percakapan ini: ${marker}. Jawab OK.`
      : turn === 11 ? "Sebutkan kode proyek yang saya berikan pada awal percakapan. Jawab kodenya saja."
      : `Catatan giliran ${turn}. ${"Rencana pekerjaan mencakup pencatatan dan verifikasi hasil. ".repeat(900)} Jawab OK.`;
    const started = Date.now();
    const accepted = await api("POST", `/api/v1/conversations/${chat.conversationId}/runs`,
      { input: { content: [{ type: "text", text }] }, options: { effort: "medium" } }, { "Idempotency-Key": randomUUID() });
    const snapshot = await follow(accepted.runId);
    const answer = snapshot.finalMessage?.content?.filter(block => block.type === "text").map(block => block.text).join("") ?? "";
    turns.push({ runId: accepted.runId, status: snapshot.status, seconds: (Date.now() - started) / 1000,
      passed: snapshot.status === "completed" && (turn !== 11 || answer.includes(marker)), usage: await usage(accepted.runId) });
    console.log(`conversation ${index} turn ${turn}: ${turns.at(-1).passed ? "PASS" : "FAIL"}`);
  }
  return { conversationId: chat.conversationId, turns };
}

try {
  const model = (await api("GET", "/api/v1/models")).current;
  const results = [];
  for (let index = 1; index <= runs; index++) results.push(await conversation(index));
  const file = path.resolve("../../artifacts/evals", `conversation-baseline-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ model, results }, null, 2));
  console.log(`report: ${file}`);
} finally { await db.end(); }

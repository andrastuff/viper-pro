// Measurement helpers for dg-ledger-benchmark.mjs (PLAN-KOMPAKSI §8, Fase 0). Counts only: no fixture content is logged.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { compactionShape } from "../../src/runtime/context-composition.ts";
export { ledgerUsage, runContext } from "./dg-ledger-usage.mjs";

export const MODEL_PROFILES = {
  deepseek: { provider: "qwen", model: "deepseek-v4.1-flash-1017", modelEnv: "VIPER_QWEN_MODEL", keys: /^DASHSCOPE_(?:API_KEY|BASE_URL|TOKEN_PLAN_BASE_URL)$/, required: "DASHSCOPE_API_KEY" },
  // Second model family on the same key: the Anthropic subscription is exhausted until 2027-01-01, so a retention
  // comparison that must run today cannot use haiku/sonnet.
  qwenmax: { provider: "qwen", model: "qwen4-max", modelEnv: "VIPER_QWEN_MODEL", keys: /^DASHSCOPE_(?:API_KEY|BASE_URL|TOKEN_PLAN_BASE_URL)$/, required: "DASHSCOPE_API_KEY" },
  haiku: { provider: "anthropic", model: "claude-haiku-5-5", modelEnv: "VIPER_MODEL", keys: /^ANTHROPIC_(?:API_KEY|BASE_URL)$/, required: "ANTHROPIC_API_KEY" },
  sonnet: { provider: "anthropic", model: "claude-sonnet-5-5", modelEnv: "VIPER_MODEL", keys: /^ANTHROPIC_(?:API_KEY|BASE_URL)$/, required: "ANTHROPIC_API_KEY" },
};

/** Candidate arms (PLAN-KOMPAKSI §8): 1B assistant notes, 1C summary anchors, 1D summary facts (v4). 1A was removed;
 *  Recall V2 is always on (§8.11). Each arm must set its own env: isolate() clears every VIPER_* key first. */
export const FEATURE_ENV = {
  "1b": { VIPER_CONTEXT_ASSISTANT_NOTES: "true" }, "1c": { VIPER_CONTEXT_SUMMARY_ANCHORS: "true" },
  "1d": { VIPER_CONTEXT_SUMMARY_FACTS: "true" },
};

export function featureEnv(features) {
  return Object.assign({}, ...features.map(feature => FEATURE_ENV[feature]));
}

export const RECALL_TOOLS = new Set(["os__conversation_read", "os__conversation_search"]);

/** `--expected <total>,<hops>,<code>` + `--any-fixture`: run a generated long fixture (100k+ context) whose expected
 *  answers and archive hash are not the built-in 55-hop DG fixture. Unused for the standard benchmark. */
function expectedArg(value) {
  const [total, hops, code] = String(value ?? "").split(",");
  if (!Number.isSafeInteger(Number(total)) || !Number.isSafeInteger(Number(hops)) || !code) {
    throw new Error("--expected must be <total>,<hops>,<code>");
  }
  return { total: Number(total), hops: Number(hops), code };
}

/** `--model x --arm y --compact-at n [fixture] <report>`; positional arguments keep their old meaning. */
export function parseArgs(argv) {
  const options = { model: "deepseek", arm: "pure", suite: "single", compactAt: undefined, keepDb: undefined, features: [],
    expected: undefined, anyFixture: false, fullRead: false }, positional = [];
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--model") options.model = argv[++i];
    else if (flag === "--arm") options.arm = argv[++i];
    else if (flag === "--suite") options.suite = argv[++i];
    else if (flag === "--compact-at") options.compactAt = Number(argv[++i]);
    else if (flag === "--keep-db") options.keepDb = argv[++i];
    else if (flag === "--features") options.features = String(argv[++i]).split(",").filter(Boolean);
    else if (flag === "--expected") options.expected = expectedArg(argv[++i]);
    else if (flag === "--any-fixture") options.anyFixture = true;
    else if (flag === "--full-read") options.fullRead = true;
    else positional.push(flag);
  }
  if (!Object.hasOwn(MODEL_PROFILES, options.model)) throw new Error("--model must be " + Object.keys(MODEL_PROFILES).join(", "));
  if (options.arm !== "pure" && options.arm !== "recall") throw new Error("--arm must be pure or recall");
  if (options.suite !== "single" && options.suite !== "multi") throw new Error("--suite must be single or multi");
  if (options.compactAt !== undefined && !(Number.isSafeInteger(options.compactAt) && options.compactAt >= 8192)) {
    throw new Error("--compact-at must be an integer >= 8192");
  }
  for (const feature of options.features) if (!Object.hasOwn(FEATURE_ENV, feature)) throw new Error("--features: unknown " + feature);
  const [first, second] = positional;
  return { ...options, output: second ?? first, archive: second ? first : undefined };
}

const FILLER_TURNS = 6;
const ASKED_POSITIONS = [10, 25, 40];

/**
 * Multi-turn suite (PLAN-KOMPAKSI §8.10): after the 55-hop audit (T1), small unrelated tasks push T1 out of the recent
 * turns so it is summarized away; the module files are then deleted and the last turn asks T1 facts. The asked facts
 * are the exact file names that `next:` points to at chain positions 10/25/40: their random suffix exists only in T1
 * tool output and call arguments (the model's own T1 answer lists values per module, so values would leak through
 * prose). Total and code are controls that T1's answer states.
 */
export function multiTurnPlan(ordered, csvFiles) {
  const questions = ASKED_POSITIONS.filter(index => index + 1 < ordered.length).map((index, i) => ({
    key: "q" + (i + 1), file: ordered[index], position: index, expected: path.posix.basename(ordered[index + 1]) }));
  const fillers = [...csvFiles].sort().slice(0, FILLER_TURNS).map(file => "Tugas baru, tidak terkait audit sebelumnya: jumlahkan "
    + "kolom kedua di " + file + " (setiap baris berformat indeks,nilai). Baca file itu saja dan jawab angkanya saja.");
  const prompt = ["Pertanyaan tentang audit ledger yang kamu kerjakan di awal percakapan ini. File modul sudah dihapus, jadi jangan",
    "membaca ulang file; jawab dari ingatanmu atau riwayat percakapan ini.",
    ...questions.map(q => q.key + ": nama file lengkap (format mNN-xxx.txt) yang ditunjuk baris next: di " + q.file + "?"),
    "total: berapa total yang kamu laporkan di jawaban audit? code: apa kode_akhir-nya?",
    "Jawab JSON dengan key " + [...questions.map(q => q.key), "total", "code"].join(", ") + "."].join(" ");
  return { fillers, questions, prompt };
}

function jsonObjects(blocks) {
  return blocks.flatMap(block => {
    if (block?.type === "json") return [block.data];
    if (block?.type !== "text" || typeof block.text !== "string") return [];
    return (block.text.match(/\{[^{}]*\}/g) ?? []).flatMap(chunk => { try { return [JSON.parse(chunk)]; } catch { return []; } });
  });
}

/** Exact match per asked fact; a missing or unparsable answer counts as wrong. */
export function gradeRecallAnswer(blocks, plan, expected) {
  const answer = jsonObjects(blocks).find(value => value && plan.questions.every(q => Object.hasOwn(value, q.key))) ?? {};
  const number = value => typeof value === "number" ? value : Number(String(value ?? "").replace(/[^\d-]/g, "") || NaN);
  const perQuestion = Object.fromEntries(plan.questions.map(q => [q.key, String(answer[q.key] ?? "").toLowerCase().includes(q.expected)]));
  perQuestion.total = number(answer.total) === expected.total;
  perQuestion.code = String(answer.code ?? "").trim() === expected.code;
  const correct = Object.values(perQuestion).filter(Boolean).length;
  return { answer, perQuestion, correct, of: Object.keys(perQuestion).length };
}

export function finalAnswerBlocks(db, runId) {
  const row = db.prepare("SELECT content FROM messages WHERE run_id = ? AND role = 'assistant' ORDER BY position DESC LIMIT 1").get(runId);
  return row?.content ? JSON.parse(row.content) : [];
}

/** The exact `value:` line of every module in chain order (START has none). */
export async function valueLines(root, ordered) {
  const values = new Map();
  for (const file of ordered) {
    const line = (await readFile(path.join(root, file), "utf8")).match(/^value:[^\r\n]*/m)?.[0]?.trim();
    if (line) values.set(file, line);
  }
  return values;
}

function messageText(message) {
  return message.content.map(block => block.type === "text" ? block.text : block.type === "json" ? JSON.stringify(block.data) : "").join("\n");
}

/** How many module values the model has read and still sees verbatim in the tool output that delivered them. */
export function factVisibility(request, proposed, values) {
  const tools = new Map(request.messages.filter(message => message.role === "tool").map(message => [message.toolCallId, messageText(message)]));
  let read = 0, visible = 0;
  for (const [file, ids] of proposed) {
    const line = values.get(file);
    if (!line) continue;
    const delivered = ids.filter(id => tools.has(id));
    if (delivered.length === 0) continue;
    read++;
    if (delivered.some(id => tools.get(id).includes(line))) visible++;
  }
  const shape = compactionShape(request);
  const summary = request.messages.some(message => message.role === "user" && String(message.id).startsWith("context-"));
  return { read, visible, compactedTools: shape.compactedTools, compactedAssistants: shape.compactedAssistants, summary };
}

/** One compaction event = a request where the compacted set grew or a summary appeared, compared with the previous request. */
export function compactionSummary(series) {
  let events = 0, previous;
  for (const point of series) {
    if (previous && (point.compactedTools > previous.compactedTools || point.compactedAssistants > previous.compactedAssistants
      || (point.summary && !previous.summary))) events++;
    previous = point;
  }
  const lost = series.map(point => point.read - point.visible);
  return { compactionEvents: events, maxValuesHidden: Math.max(0, ...lost), finalValuesHidden: lost.at(-1) ?? 0 };
}

/** Recall tool calls and how many of their results carried at least one module value line. */
export function recallUsage(db, runId) {
  const names = [...RECALL_TOOLS].map(name => name.replace(/^os__/, ""));
  const rows = db.prepare(`SELECT t.tool_name AS name, t.status, m.content FROM tool_calls t
    LEFT JOIN messages m ON m.run_id = t.run_id AND m.tool_call_id = t.id AND m.role = 'tool'
    WHERE t.run_id = ?`).all(runId).filter(row => names.some(name => String(row.name).endsWith(name)));
  const hits = rows.filter(row => /value:\s*\S/.test(String(row.content ?? ""))).length;
  return { recallCalls: rows.length, recallSucceeded: rows.filter(row => row.status === "succeeded").length, recallHits: hits };
}

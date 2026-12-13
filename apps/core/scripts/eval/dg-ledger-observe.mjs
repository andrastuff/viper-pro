// Measurement helpers for dg-ledger-benchmark.mjs (PLAN-KOMPAKSI §8, Fase 0). Counts only: no fixture content is logged.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { compactionShape } from "../../src/runtime/context-composition.ts";
export { ledgerUsage, runContext } from "./dg-ledger-usage.mjs";

export const MODEL_PROFILES = {
  deepseek: { provider: "qwen", model: "deepseek-v4.1-flash-1017", modelEnv: "VIPER_QWEN_MODEL", keys: /^DASHSCOPE_(?:API_KEY|BASE_URL|TOKEN_PLAN_BASE_URL)$/, required: "DASHSCOPE_API_KEY" },
  haiku: { provider: "anthropic", model: "claude-haiku-5-5", modelEnv: "VIPER_MODEL", keys: /^ANTHROPIC_(?:API_KEY|BASE_URL)$/, required: "ANTHROPIC_API_KEY" },
  sonnet: { provider: "anthropic", model: "claude-sonnet-5-5", modelEnv: "VIPER_MODEL", keys: /^ANTHROPIC_(?:API_KEY|BASE_URL)$/, required: "ANTHROPIC_API_KEY" },
};

/** Candidate arms (PLAN-KOMPAKSI §8): 1A fact profiles, 1B assistant notes, 1C summary anchors. */
export const FEATURE_ENV = {
  "1a": { VIPER_CONTEXT_TOOL_FACTS: "facts_v1_6_256" }, "1a-12": { VIPER_CONTEXT_TOOL_FACTS: "facts_v1_12_256" },
  "1b": { VIPER_CONTEXT_ASSISTANT_NOTES: "true" }, "1c": { VIPER_CONTEXT_SUMMARY_ANCHORS: "true" },
  // Lajur B (Fase 2): conversation_search inside the active conversation, before the latest compaction cut.
  recall2: { VIPER_RECALL_V2: "1" },
};

export function featureEnv(features) {
  return Object.assign({}, ...features.map(feature => FEATURE_ENV[feature]));
}

export const RECALL_TOOLS = new Set(["os__conversation_read", "os__conversation_search"]);

/** `--model x --arm y --compact-at n [fixture] <report>`; positional arguments keep their old meaning. */
export function parseArgs(argv) {
  const options = { model: "deepseek", arm: "pure", compactAt: undefined, keepDb: undefined, features: [] }, positional = [];
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--model") options.model = argv[++i];
    else if (flag === "--arm") options.arm = argv[++i];
    else if (flag === "--compact-at") options.compactAt = Number(argv[++i]);
    else if (flag === "--keep-db") options.keepDb = argv[++i];
    else if (flag === "--features") options.features = String(argv[++i]).split(",").filter(Boolean);
    else positional.push(flag);
  }
  if (!Object.hasOwn(MODEL_PROFILES, options.model)) throw new Error("--model must be deepseek, haiku or sonnet");
  if (options.arm !== "pure" && options.arm !== "recall") throw new Error("--arm must be pure or recall");
  if (options.compactAt !== undefined && !(Number.isSafeInteger(options.compactAt) && options.compactAt >= 8192)) {
    throw new Error("--compact-at must be an integer >= 8192");
  }
  for (const feature of options.features) if (!Object.hasOwn(FEATURE_ENV, feature)) throw new Error("--features: unknown " + feature);
  const [first, second] = positional;
  return { ...options, output: second ?? first, archive: second ? first : undefined };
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

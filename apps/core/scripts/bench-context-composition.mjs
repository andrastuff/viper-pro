// From apps/core: node --import tsx scripts/bench-context-composition.mjs ../../.viper/db/engine.db
// Offline replay of persisted messages grouped by run, not live provider requests.
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import ts from "typescript";
import { CompositionTracker } from "../src/runtime/context-composition.ts";
import { PrefixProbe } from "../src/runtime/prefix-probe.ts";

async function baseline(name) {
  const source = execFileSync("git", ["show", `e552810:apps/core/src/runtime/${name}.ts`], { encoding: "utf8" });
  const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext } });
  return import("data:text/javascript;base64," + Buffer.from(js.outputText).toString("base64"));
}
const oldProbe = await baseline("prefix-probe");
const oldTracker = await baseline("context-composition");
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const rows = db.prepare(`SELECT id, role, content, tool_calls, tool_call_id, outcome, run_id
  FROM messages WHERE run_id IS NOT NULL ORDER BY run_id, position, id`).all();
db.close();
if (!rows.length) throw new Error("Empty replay");
const requests = Array.from(Map.groupBy(rows, row => row.run_id), ([runId, group]) => ({
  runId, scope: {}, tools: [], model: "replay", conversationId: runId, modelCallId: "call",
  messages: group.map(row => ({
    id: row.id, role: row.role, content: JSON.parse(row.content),
    ...(row.tool_calls ? { toolCalls: JSON.parse(row.tool_calls) } : {}),
    ...(row.role === "tool" ? { toolCallId: row.tool_call_id, outcome: row.outcome } : {}),
  })),
}));

function replay(Probe, Tracker) {
  const probe = new Probe(), tracker = new Tracker();
  return requests.map(request => {
    const lengths = probe.observe(request.runId, "call", request.messages, request.tools);
    return tracker.record(request, "replay", 1, lengths);
  });
}
const old = () => replay(oldProbe.PrefixProbe, oldTracker.CompositionTracker);
const current = () => replay(PrefixProbe, CompositionTracker);
const expected = old();
const mismatches = current().filter((result, i) => !isDeepStrictEqual(result, expected[i])).length;
if (mismatches) throw new Error(`${mismatches} different reports`);
const a = [], b = [];
for (let i = -2; i < 10; i++) {
  for (const fn of i % 2 ? [current, old] : [old, current]) {
    const start = performance.now();
    fn();
    if (i >= 0) (fn === old ? a : b).push(performance.now() - start);
  }
}
function median(times) {
  const sorted = [...times].sort((x, y) => x - y);
  return (sorted[4] + sorted[5]) / 2;
}
const beforeMs = median(a), afterMs = median(b);
console.log({ runs: requests.length, messages: rows.length, mismatches, beforeMs, afterMs,
  reductionPercent: 100 * (1 - afterMs / beforeMs), pairs: a.length, wins: b.filter((ms, i) => ms < a[i]).length });

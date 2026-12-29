// From apps/core: node --import tsx scripts/bench-smart-context.mjs ../../.viper/db/engine.db
// One persisted history per run. Never print prompts, tool arguments, or results.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { unlinkSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { applySmartContext } from "../src/runtime/smart-context.ts";

async function baseline() {
  const prefix = randomUUID();
  const files = [];
  try {
    for (const name of ["thrashing-guard", "smart-context"]) {
      const source = execFileSync("git", ["show", `e552810:apps/core/src/runtime/${name}.ts`], { encoding: "utf8" });
      const file = new URL(`./${prefix}-${name}.ts`, import.meta.url);
      const code = source.replaceAll('from "./', 'from "../src/runtime/')
        .replaceAll("../src/runtime/thrashing-guard.js", `./${prefix}-thrashing-guard.ts`);
      writeFileSync(file, code, { flag: "wx" });
      files.push(file);
    }
    return (await import(files[1].href)).applySmartContext;
  } finally {
    for (const file of files) unlinkSync(file);
  }
}

const before = await baseline();
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const rows = db.prepare(`SELECT id, role, content, tool_calls, tool_call_id, outcome, run_id
  FROM messages WHERE run_id IS NOT NULL ORDER BY run_id, position, id`).all();
db.close();
if (!rows.length) throw new Error("No messages to replay");
const batches = Array.from(Map.groupBy(rows, row => row.run_id).values(), group => group.map(row => ({
  id: row.id, role: row.role, content: JSON.parse(row.content),
  ...(row.tool_calls ? { toolCalls: JSON.parse(row.tool_calls) } : {}),
  ...(row.role === "tool" ? { toolCallId: row.tool_call_id, outcome: row.outcome } : {}),
})));

let steps = 0, mismatches = 0;
for (const batch of batches) {
  const old = before(batch), candidate = applySmartContext(batch);
  steps += old.analysis.steps.length;
  if (!isDeepStrictEqual(old.analysis, candidate.analysis)
    || JSON.stringify(old.messages) !== JSON.stringify(candidate.messages)) mismatches++;
}
if (mismatches || !steps) throw new Error(`Mismatches: ${mismatches}, steps: ${steps}`);

const a = [], b = [];
for (let i = -2; i < 10; i++) {
  for (const fn of i % 2 ? [applySmartContext, before] : [before, applySmartContext]) {
    const start = performance.now();
    for (const batch of batches) fn(batch);
    if (i >= 0) (fn === before ? a : b).push(performance.now() - start);
  }
}
function median(times) {
  const sorted = times.toSorted((x, y) => x - y);
  return (sorted[4] + sorted[5]) / 2;
}
const beforeMs = median(a), afterMs = median(b);
console.log({ runs: batches.length, messages: rows.length, steps, mismatches, beforeMs, afterMs,
  reductionPercent: 100 * (1 - afterMs / beforeMs), pairs: a.length, wins: b.filter((ms, i) => ms < a[i]).length });

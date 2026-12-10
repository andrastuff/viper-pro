// Synchronous cost per model call of the diagnostics that serialize the whole request on the event loop.
// Run: node --import tsx scripts/bench-sync-cost.mjs [messages=240] [kbPerToolMessage=5]
import { performance } from "node:perf_hooks";
import { contextComposition, compactionShape } from "../src/runtime/context-composition.ts";
import { PrefixProbe } from "../src/runtime/prefix-probe.ts";
import { approximateRequestTokens } from "../src/models/context-calibration.ts";

const count = Number(process.argv[2] ?? 240);
const kb = Number(process.argv[3] ?? 5);
const code = (n) => Array.from({ length: Math.ceil(n / 60) }, (_, i) => `export const value${i} = compute(${i}, "text-${i}"); // note`).join("\n").slice(0, n);
const messages = [{ id: "u", role: "user", content: [{ type: "text", text: "Goal" }] }];
for (let i = 0; i < count; i++) {
  messages.push({ id: `a${i}`, role: "assistant", content: [], toolCalls: [{ id: `c${i}`, name: "os__os_file_read", arguments: { path: `src/file${i}.ts` } }] });
  messages.push({ id: `t${i}`, role: "tool", toolCallId: `c${i}`, outcome: "success", content: [{ type: "text", text: code(kb * 1024) }] });
}
const tools = Array.from({ length: 60 }, (_, i) => ({ name: `tool_${i}`, description: "d".repeat(150), inputSchema: { type: "object", properties: { a: { type: "string" } } } }));
const request = { model: "bench", runId: "r", modelCallId: "m", conversationId: "c", scope: { actorId: "a", appId: "b" }, tools, messages };
const bytes = JSON.stringify(messages).length;

const stats = (fn, n = 15) => {
  fn(); // warm
  const t = [];
  for (let i = 0; i < n; i++) { const s = performance.now(); fn(); t.push(performance.now() - s); }
  t.sort((a, b) => a - b);
  return { median: +t[Math.floor(n / 2)].toFixed(1), max: +t[n - 1].toFixed(1) };
};
let probeId = 0;
const rows = {
  contextComposition: stats(() => contextComposition(request)),
  compactionShape: stats(() => compactionShape(request)),
  approximateRequestTokens: stats(() => approximateRequestTokens(request)),
  prefixProbeObserve: stats(() => new PrefixProbe().observe(`run${probeId++}`, "m", messages, tools)),
};
const total = Object.values(rows).reduce((sum, row) => sum + row.median, 0);
console.log(JSON.stringify({ messages: messages.length, requestKB: Math.round(bytes / 1024), rows, sumMedianMs: +total.toFixed(1) }, null, 1));

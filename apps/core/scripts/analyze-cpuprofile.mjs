// Where a V8 .cpuprofile spent its time, and what ran during the long stretches that block the event loop.
// Run: node scripts/analyze-cpuprofile.mjs <file.cpuprofile> [minStretchMs=100] [top=8]
// A "stretch" is consecutive samples that are not (idle). It is an upper bound for lag: the loop is busy, not necessarily starved.
import fs from "node:fs";

const [file, minArg, topArg] = process.argv.slice(2);
if (!file) { console.error("usage: analyze-cpuprofile.mjs <file> [minStretchMs] [top]"); process.exit(2); }
const minMs = Number(minArg ?? 100), top = Number(topArg ?? 8);
const profile = JSON.parse(fs.readFileSync(file, "utf8"));
const nodes = new Map(profile.nodes.map(node => [node.id, node]));
const parent = new Map();
for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);

const label = node => {
  const frame = node.callFrame;
  const url = frame.url ? frame.url.replace(/^file:\/\/\/?/, "").replace(/\\/g, "/").split("/").slice(-3).join("/") : "";
  return `${frame.functionName || "(anonymous)"}${url ? ` ${url}:${frame.lineNumber + 1}` : ""}`;
};
const IDLE = "(idle)";
const isIdle = id => nodes.get(id).callFrame.functionName === IDLE;
// Where the code lives, from the closest frame that is not a node: internal or native one.
const owner = id => {
  for (let at = id; at !== undefined; at = parent.get(at)) {
    const url = nodes.get(at).callFrame.url;
    if (url && !url.startsWith("node:") && !url.includes("node_modules")) return label(nodes.get(at));
  }
  return "(no application frame)";
};

const self = new Map();          // function -> self ms
const total = { busy: 0, idle: 0 };
const stretches = [];
let current = undefined;
profile.samples.forEach((id, index) => {
  const ms = (profile.timeDeltas[index] ?? 0) / 1000;
  const idle = isIdle(id);
  total[idle ? "idle" : "busy"] += ms;
  if (!idle) self.set(label(nodes.get(id)), (self.get(label(nodes.get(id))) ?? 0) + ms);
  if (idle) { if (current) { stretches.push(current); current = undefined; } return; }
  current ??= { ms: 0, self: new Map(), owners: new Map() };
  current.ms += ms;
  const name = label(nodes.get(id));
  current.self.set(name, (current.self.get(name) ?? 0) + ms);
  const who = owner(id);
  current.owners.set(who, (current.owners.get(who) ?? 0) + ms);
});
if (current) stretches.push(current);

const rank = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, ms]) => `${ms.toFixed(1)}ms ${name}`);
const long = stretches.filter(stretch => stretch.ms >= minMs).sort((a, b) => b.ms - a.ms);
const durationMs = (profile.endTime - profile.startTime) / 1000;
console.log(JSON.stringify({
  durationMs: Math.round(durationMs), busyMs: Math.round(total.busy), idleMs: Math.round(total.idle), samples: profile.samples.length,
  stretchesOver: { thresholdMs: minMs, count: long.length, totalMs: Math.round(long.reduce((sum, s) => sum + s.ms, 0)), maxMs: Math.round(long[0]?.ms ?? 0) },
  topSelfTime: rank(self, top),
  longestStretches: long.slice(0, 5).map(stretch => ({ ms: Math.round(stretch.ms), topSelf: rank(stretch.self, 4), topOwner: rank(stretch.owners, 3) })),
}, null, 1));

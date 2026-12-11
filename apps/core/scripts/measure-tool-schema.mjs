// Measures how much of the first-call prefix is tool-schema text, and what a deterministic "slimmer" would save.
// Usage (from apps/core, dist/ built):  node scripts/measure-tool-schema.mjs
import { OS_TOOLS_DEFINITIONS } from "../dist/tools/os/registry/index.js";
import { CORE_PINNED_TOOLS } from "../dist/config/core-tools.js";

const SAFE = 9007199254740991;
// Variants: "safe" removes only noise the model cannot use; "aggressive" also removes length/pattern validation hints.
function slim(node, mode) {
  if (Array.isArray(node)) return node.map(item => slim(item, mode));
  if (node === null || typeof node !== "object") return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "$schema") continue;
    if (key === "additionalProperties" && value === false) continue;
    if ((key === "minimum" && value === -SAFE) || (key === "maximum" && value === SAFE)) continue;
    if (key === "exclusiveMinimum" && value === 0 && node.type === "integer") { out.minimum = 1; continue; }
    if (mode === "aggressive" && (key === "maxLength" || key === "minLength" || key === "pattern" || key === "format")) continue;
    out[key] = typeof value === "object" ? slim(value, mode) : value;
  }
  return out;
}

const pinned = new Set(CORE_PINNED_TOOLS);
const size = value => JSON.stringify(value).length;
const tools = OS_TOOLS_DEFINITIONS.filter(tool => pinned.has(tool.name));
const rows = tools.map(tool => ({ name: tool.name, desc: tool.description.length, schema: size(tool.inputSchema),
  safe: size(slim(tool.inputSchema, "safe")), aggressive: size(slim(tool.inputSchema, "aggressive")) }));
rows.sort((a, b) => b.desc + b.schema - (a.desc + a.schema));
const total = key => rows.reduce((sum, row) => sum + row[key], 0);
const base = total("desc") + total("schema");
console.log(`registry tools: ${OS_TOOLS_DEFINITIONS.length}, pinned among them: ${tools.length} (of ${CORE_PINNED_TOOLS.length} pinned names; the rest are non-OS tools)`);
console.log(`description chars: ${total("desc")}   schema chars: ${total("schema")}   (desc+schema = ${base})`);
for (const mode of ["safe", "aggressive"]) {
  const saved = total("schema") - total(mode);
  console.log(`${mode.padEnd(10)} schema chars: ${total(mode)}  saves ${saved} chars = ${(100 * saved / base).toFixed(1)}% of desc+schema`);
}
console.log("top 10 by size:");
for (const row of rows.slice(0, 10)) console.log(`  ${row.name.padEnd(28)} desc=${row.desc} schema=${row.schema} safe=${row.safe} aggr=${row.aggressive}`);
console.log("sample slim (safe) os_file_read:", JSON.stringify(slim(tools.find(tool => tool.name === "os_file_read").inputSchema, "safe")));

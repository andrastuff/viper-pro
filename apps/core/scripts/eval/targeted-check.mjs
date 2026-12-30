// node --import tsx scripts/eval/targeted-check.mjs from apps/core.
// Define the reference pairs using the TypeScript AST independently of the selector.
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import ts from "typescript";
import { resolveTargetedChecks } from "../../src/tools/os/targeted-check.ts";

const root = path.resolve(import.meta.dirname, "../..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
const corpus = createHash("sha256");
const tests = new Map(), sources = new Set(), pairs = new Map();
for (const dir of ["tests", "test", "src"]) {
  const entries = await fs.readdir(path.join(root, dir), { recursive: true, withFileTypes: true })
    .catch(error => { if (error.code === "ENOENT") return []; throw error; });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = path.relative(root, path.join(entry.parentPath, entry.name)).replaceAll("\\", "/");
    if (/\.(test|spec)\.[cm]?[tj]sx?$/i.test(file)) {
      const text = await fs.readFile(path.join(root, file), "utf8");
      tests.set(file, text);
      corpus.update(file).update("\0").update(text).update("\0");
    } else if (dir === "src" && /\.[cm]?[tj]sx?$/.test(file)) sources.add(file);
  }
}

function record(file, specifier) {
  if (!specifier || !ts.isStringLiteralLike(specifier) || !specifier.text.startsWith(".")) return;
  const base = path.posix.join(path.posix.dirname(file), specifier.text);
  const stem = base.replace(/\.[cm]?[jt]sx?$/, "");
  const source = [base, stem + ".ts", stem + ".tsx", stem + ".mts", stem + ".cts", base + "/index.ts"].find(p => sources.has(p));
  if (!source) return;
  if (!pairs.has(source)) pairs.set(source, new Set());
  pairs.get(source).add(file);
}
for (const [file, text] of tests) {
  const visit = node => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) record(file, node.moduleSpecifier);
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require"))) record(file, node.arguments[0]);
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest));
}

// Freeze the original rule for a paired comparison on the same tree.
function legacy(source) {
  const stem = path.parse(source).name;
  if (stem === "index" || stem.length < 3) return [];
  const escaped = stem.replace(/[.*+?^$()|[\]{}\\]/g, "\\$&");
  const pattern = new RegExp("(?:^|[/_.'\"\\\\-])" + escaped + "(?:[._'\"/\\\\-]|$)", "i");
  return [...tests].filter(([file, text]) => pattern.test(file) || pattern.test(text)).map(([file]) => file);
}

if (!pairs.size) throw new Error("No direct imports found");
const first120 = new Set([...tests.keys()].slice(0, 120));
const rows = { legacy: [0, 0], uncapped: [0, 0], actual: [0, 0] };
const times = [];
let total = 0, ceiling = 0, lost = 0, different = 0;
await resolveTargetedChecks(root, [pairs.keys().next().value]);
for (const [source, expected] of pairs) {
  const matches = legacy(source);
  const old = matches.filter(file => first120.has(file)).slice(0, 6);
  const start = performance.now();
  const { tests: actual } = await resolveTargetedChecks(root, [source]);
  times.push(performance.now() - start);
  if (actual.length > 6 || new Set(actual).size !== actual.length) throw new Error("Invalid selection");
  if (JSON.stringify(old) !== JSON.stringify(actual)) different++;
  total += expected.size;
  ceiling += Math.min(6, expected.size);
  lost += old.filter(file => expected.has(file) && !actual.includes(file)).length;
  for (const [name, selected] of Object.entries({ legacy: old, uncapped: matches.slice(0, 6), actual })) {
    const hits = selected.filter(file => expected.has(file)).length;
    rows[name][0] += hits;
    if (hits) rows[name][1]++;
  }
}
times.sort((a, b) => a - b);
const percentile = p => +times[Math.ceil(p * times.length) - 1].toFixed(2);
const metrics = Object.fromEntries(Object.entries(rows).map(([name, [hits, covered]]) =>
  [name, { hits, recallPct: +(100 * hits / total).toFixed(2), covered }]));
console.log(JSON.stringify({
  revision: git("rev-parse", "--short", "HEAD"), node: process.version, platform: process.platform,
  corpus: corpus.digest("hex").slice(0, 12), selector: git("hash-object", "src/tools/os/targeted-check.ts").slice(0, 12),
  tests: tests.size, sources: pairs.size, pairs: total, ceiling, ...metrics, lost, different,
  warmMs: { p50: percentile(.5), p95: percentile(.95) },
}, null, 2));

// VP-03. Default is offline. Never connects to the user's Viper service or loads external tasks.
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { performance } from "node:perf_hooks";
import { build, fixtureHash, grade, reference, sha, tasks } from "./code-fixtures.mjs";
import { budget, effort, liveModel, modelId, trial } from "./code-trial.mjs";
import { compare, schedule } from "./code-report.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const expectedHash = "7bde499601ed77dc648c0bd8c57edc0d7710c2c6e58c3f86edb4236c64d0ef65";
const { values } = parseArgs({ options: { live: { type: "boolean" }, split: { type: "string", default: "dev" },
  runs: { type: "string", default: "3" }, recompute: { type: "string" } } });
const runs = Number(values.runs);
if (!["dev","release","all"].includes(values.split) || ![1,2,3].includes(runs)) throw Error("Invalid split or trial count");

function controls() {
  if (fixtureHash !== expectedHash) throw Error("Fixture snapshot changed. Review and freeze a new version.");
  for (const task of tasks) {
    const fixed = reference(task);
    if (grade(task, task.files, ".").note !== "wrong" || grade(task, task.files).pass ||
        !grade(task, fixed).pass || grade(task, { ...fixed, "examples.json": "[]" }).pass ||
        grade(task, { ...fixed, [task.units[0].path]: "function solve(){return null;}" }).pass) {
      throw Error("Grader control failed for " + task.id);
    }
  }
  return { tasks: tasks.length, controlsPerTask: 5, pass: true };
}

function print(report) {
  const { splits } = compare(report);
  for (const [name, split] of Object.entries(splits)) {
    const { engine, smart, complete, wins, regressions, ties } = split;
    console.log(JSON.stringify({ name, complete, wins, regressions, ties, engine: engine.passed, smart: smart.passed }));
  }
}

async function run() {
  if (values.recompute) {
    const report = JSON.parse(await fs.readFile(values.recompute, "utf8"));
    if (report.protocol !== "VP03-v2" || report.fixtureHash !== fixtureHash || !report.controls.pass) throw Error("Unknown exercise set");
    const summary = compare(report);
    if (JSON.stringify(summary) !== JSON.stringify(report.summary)) throw Error("Stored comparison differs from trials");
    return print(report);
  }
  const controlsResult = controls();
  console.log(JSON.stringify({ fixtureHash, ...controlsResult }));
  if (!values.live) return;
  const started = performance.now();
  const binding = await liveModel();
  const manifest = tasks.filter(t => values.split === "all" || t.split === values.split)
    .map(({ id, revision, split }) => ({ id, revision, split }));
  const engine = JSON.parse(await fs.readFile(path.join(root, "vendor/engine.json"), "utf8"));
  const sourceFiles = ["scripts/eval/benchmark-code.mjs","scripts/eval/code-fixtures.mjs","scripts/eval/code-report.mjs",
    "scripts/eval/code-trial.mjs","scripts/eval/benchmark-metrics.mjs","src/runtime/smart-context.ts","src/runtime/supersede.ts",
    "src/runtime/observation-dedupe.ts","src/models/binding.ts","package-lock.json"];
  const sources = Object.fromEntries(await Promise.all(sourceFiles.map(async f => [f, sha(await fs.readFile(path.join(root,f)))])));
  const at = new Date().toISOString();
  const report = { protocol: "VP03-v2", at, revision: execFileSync("git", ["rev-parse","HEAD"], { cwd:root, encoding:"utf8" }).trim(), sources,
    engine: engine.sha256, fixtureHash, manifest, controls: controlsResult, build, node: process.version, runs,
    provider: binding.provider, model: modelId, effort, budget, price: null, cache: "provider-managed",
    startupMs: Math.round(performance.now() - started), results: [] };
  const dir = path.resolve(root, "../../artifacts/evals");
  const file = path.join(dir, "vp03-" + at.replace(/[:.]/g,"-") + ".json");
  await fs.mkdir(dir, { recursive:true });
  console.log("Report",file);
  const save = async () => {
    report.summary = compare(report);
    await fs.writeFile(file + ".tmp", JSON.stringify(report, null, 2) + "\n");
    await fs.rename(file + ".tmp", file);
  };
  await save();
  // Sequential arms within each pair. Two independent tasks may be in flight. Persist every pair.
  for (const split of ["dev","release"]) {
    const plans = schedule(manifest.filter(t => t.split === split), runs);
    for (let i=0; i<plans.length; i+=2) {
      const batch = await Promise.all(plans.slice(i,i+2).map(async ({id,n,order}) => {
        const task = tasks.find(t => t.id === id), rows = [];
        for (const arm of order) {
          const row = await trial(task,arm,n,binding);
          rows.push(row);
          console.log(id,n,arm,row.status,row.failure ?? "pass",row.elapsedMs,row.usage.input,row.usage.output);
          if (row.failure === "provider") break;
        }
        return rows;
      }));
      report.results.push(...batch.flat());
      await save();
      if (batch.flat().some(r => r.failure === "provider")) throw Error("Provider error. Comparison incomplete.");
      if (split === "dev" && i === 0 && !batch.flat().some(r => r.variant === "smart" && r.requestsWithNotes > 0)) {
        throw Error("No reminder reached the candidate model. Stop before release.");
      }
    }
  }
  print(report);
}
run().catch(error => {
  // No provider bodies, prompt or tool content in console output.
  console.error(error.message?.startsWith("Provider error") ? error.message : "Benchmark stopped: " + error.name);
  process.exitCode = 1;
});

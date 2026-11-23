import { readFile } from "node:fs/promises";

const [baselinePath, candidatePath] = process.argv.slice(2);
if (!baselinePath || !candidatePath) throw new Error("Usage: compare-learning.mjs <baseline report> <candidate report>");
const [baseline, candidate] = await Promise.all([baselinePath, candidatePath].map(async file =>
  JSON.parse(await readFile(file, "utf8"))));
if (baseline.summary.effort !== candidate.summary.effort) throw new Error("Effort must match");

function index(report) {
  const tasks = new Map(report.results.map(task => [task.id, task]));
  if (!tasks.size || tasks.size !== report.results.length) throw new Error("Expected nonempty, unique task IDs");
  return tasks;
}

const control = index(baseline);
const treatment = index(candidate);
if (control.size !== treatment.size || [...control.keys()].some(id => !treatment.has(id))) {
  throw new Error("Reports must contain the same tasks");
}

const cases = [...control].map(([id, before]) => {
  const after = treatment.get(id);
  if (typeof before.passed !== "boolean" || typeof after.passed !== "boolean") throw new Error(`Invalid result for ${id}`);
  return { id, before: before.passed, after: after.passed };
});
const regressions = cases.filter(task => task.before && !task.after).map(task => task.id);
const improvements = cases.filter(task => !task.before && task.after).map(task => task.id);
console.log(JSON.stringify({ cases, regressions, improvements }, null, 2));
if (regressions.length) process.exitCode = 1;

import { median, succeeded, summarize } from "./benchmark-metrics.mjs";
import { variants } from "./code-trial.mjs";

const byArm = fn => Object.fromEntries(variants.map(v => [v, fn(v)]));
const total = (rows, fn) => rows.length && rows.map(fn).every(Number.isFinite) ? rows.reduce((sum, row) => sum + fn(row), 0) : null;
function stats(rows) {
  const times = rows.map(r => r.elapsedMs).sort((a, b) => a - b);
  const cost = total(rows, r => r.usage.cost);
  const base = summarize(rows);
  return { ...base, p50Ms: times.length ? median(times) : null, p95Ms: times[Math.ceil(times.length * .95) - 1] ?? null,
    verified: rows.filter(r => r.verified).length, trialsWithNotes: rows.filter(r => r.requestsWithNotes > 0).length,
    retries: total(rows, r => r.retries),
    denials: total(rows, r => r.rejectedApprovals), tools: total(rows, r => r.toolCalls),
    totalInput: total(rows, r => r.usage.input), totalOutput: total(rows, r => r.usage.output),
    totalCacheRead: total(rows, r => r.usage.cacheRead), cost, costPerSuccess: cost !== null && base.passed ? cost / base.passed : null };
}

function paired(rows, task, runs) {
  const indexed = new Map(rows.map(r => [r.variant + "/" + r.n, r]));
  if (indexed.size !== rows.length || rows.some(r => !variants.includes(r.variant) || r.revision !== task.revision ||
      r.split !== task.split || !Number.isInteger(r.n) || r.n < 1 || r.n > runs)) throw Error("Mismatched trials");
  const pairs = [];
  for (let n = 1; n <= runs; n++) {
    const a = indexed.get("engine/" + n), b = indexed.get("smart/" + n);
    if (!a || !b) continue;
    const delta = fn => [a,b].every(r => Number.isFinite(fn(r))) ? fn(b) - fn(a) : null;
    pairs.push({ n, a: a.runId, b: b.runId, passed: Number(succeeded(b)) - Number(succeeded(a)),
      ms: delta(r => r.elapsedMs), tools: delta(r => r.toolCalls), input: delta(r => r.usage.input),
      output: delta(r => r.usage.output), cacheRead: delta(r => r.usage.cacheRead), cost: delta(r => r.usage.cost) });
  }
  return { pairs, complete: pairs.length === runs,
    passes: byArm(v => rows.filter(r => r.variant === v && succeeded(r)).length) };
}

export function compare(report) {
  const { manifest, results, runs } = report;
  if (results.some(r => r.variant === "smart" ? !(r.projections > 0) : r.projections !== 0 || r.requestsWithNotes !== 0)) {
    throw Error("Missing A/B projection evidence");
  }
  if (new Set(results.map(r => r.runId)).size !== results.length ||
      results.some(r => !manifest.some(t => t.id === r.suite))) throw Error("Unknown or duplicate trial");
  const perTask = Object.fromEntries(manifest.map(task =>
    [task.id, paired(results.filter(r => r.suite === task.id), task, runs)]));
  const splits = Object.fromEntries([...new Set(manifest.map(t => t.split))].map(split => {
    const tasks = manifest.filter(t => t.split === split).map(t => perTask[t.id]);
    const pairs = tasks.flatMap(t => t.pairs);
    return [split, { complete: tasks.every(t => t.complete), wins: pairs.filter(p => p.passed > 0).length,
      regressions: pairs.filter(p => p.passed < 0).length, ties: pairs.filter(p => p.passed === 0).length,
      ...byArm(v => ({ ...stats(results.filter(r => r.split === split && r.variant === v)),
        allRunsPassed: tasks.filter(t => t.passes[v] === runs).length })) }];
  }));
  return { perTask, splits };
}

export function schedule(manifest, runs) {
  return Array.from({ length: runs }, (_, i) => manifest.map((t, j) => ({
    id: t.id, n: i+1, order: (i+j)%2 ? [...variants].reverse() : [...variants],
  }))).flat();
}

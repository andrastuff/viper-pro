// Diagnostic only. Keep the release snapshot and grading unchanged.
import fs from "node:fs/promises";
import path from "node:path";
import { fixtureHash, grade, reference, sha, tasks } from "./code-fixtures.mjs";
import { budget, effort, liveModel, modelId, trial } from "./code-trial.mjs";
import { succeeded } from "./benchmark-metrics.mjs";

const original = tasks.find(t => t.id === "approval-denied");
const schema = "Input x adalah percobaan yang ditolak. x.later berisi percobaan sesudahnya. " +
  "Pada x dan tiap elemen x.later, id adalah ID worktree dan preview adalah boolean opsional " +
  "(jika tidak ada berarti false, yaitu penghapusan). ok pada percobaan berikutnya adalah boolean sukses.";
const versions = { original, schema: { ...original, spec: original.spec + " " + schema } };
const probeOutput = process.argv.includes("--output");
const probeProOutput = process.argv.includes("--pro-output");
const probeSchema = process.argv.includes("--schema");
const limits = probeProOutput ? { ...budget, maxOutputTokens: 16384, maxTotalTokens: 64000 }
  : probeOutput ? { ...budget, maxOutputTokens: 4096 } : budget;
const single = probeSchema ? "schema" : "original";
const order = probeOutput ? [[single], [single], [single]]
  : [["original", "schema"], ["schema", "original"], ["original", "schema"]];

async function diagnose(binding, version, n) {
  const calls = [];
  const gateway = {
    capabilities: binding.gateway.capabilities,
    async generate(request, options) {
      const counts = {};
      const result = await binding.gateway.generate(request, { ...options, onEvent: async event => {
        counts[event.type] = (counts[event.type] ?? 0) + 1;
        await options?.onEvent?.(event);
      } });
      calls.push({ limit: request.maxOutputTokens, counts, result: result.ok ? result.decision.kind : result.error.code,
        input: result.usage?.inputTokens ?? null, output: result.usage?.outputTokens ?? null });
      return result;
    },
  };
  const row = await trial(versions[version], "smart", n, { model: binding.model, gateway }, limits);
  return { version, calls, ...row };
}

async function main() {
  for (const task of Object.values(versions)) {
    if (grade(task, task.files, ".").pass || !grade(task, reference(task)).pass) throw Error("Invalid control");
  }
  const specs = Object.fromEntries(Object.entries(versions).map(([k,t]) => [k, sha(t.spec)]));
  console.log({ fixtureHash, specs, order, limits });
  if (!process.argv.includes("--live")) return;
  const binding = await liveModel();
  const at = new Date().toISOString();
  const report = { at, fixtureHash, specs, order, budget: limits, effort, provider: binding.provider, model: modelId, results: [] };
  const dir = path.resolve(import.meta.dirname, "../../../../artifacts/evals");
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, "approval-" + at.replace(/[:.]/g, "-") + ".json");
  console.log(file);
  for (const [index, pair] of order.entries()) {
    for (const version of pair) {
      const row = await diagnose(binding, version, index + 1);
      report.results.push(row);
      await fs.writeFile(file, JSON.stringify(report, null, 2) + "\n");
      console.log(version, row.n, succeeded(row), row.failure, row.elapsedMs, row.usage.output);
      if (row.failure === "provider") throw Error("Provider unavailable");
    }
  }
}
main().catch(error => { console.error("Diagnostic stopped", error.name); process.exitCode = 1; });

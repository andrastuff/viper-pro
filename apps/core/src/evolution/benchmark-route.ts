import type { FastifyInstance } from "fastify";
import { createDefaultEfficiencyBenchmark, runBenchmarkSuite, type BenchmarkSuiteReport } from "./benchmark.js";
import type { Authenticate } from "../auth/http.js";

/** Registers `GET/POST /api/pro/eval/benchmark` so Viper UI can run & inspect live efficiency/safety evals. */
export function registerEvalBenchmarkRoutes(app: FastifyInstance, authenticate: Authenticate) {
  let lastReport: (BenchmarkSuiteReport & { readonly ranAt: string }) | null = null;

  app.get("/api/pro/eval/benchmark", async (request, reply) => {
    const auth = await authenticate(request, reply);
    if (!auth) return;
    return { ok: true, report: lastReport };
  });

  app.post("/api/pro/eval/benchmark", async (request, reply) => {
    const auth = await authenticate(request, reply);
    if (!auth) return;
    const report = await runBenchmarkSuite(createDefaultEfficiencyBenchmark());
    lastReport = { ...report, ranAt: new Date().toISOString() };
    return { ok: true, report: lastReport };
  });
}

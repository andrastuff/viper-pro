import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { bearer, fail } from "../auth/http.js";
import { createDefaultEfficiencyBenchmark, runBenchmarkSuite, type BenchmarkSuiteReport } from "./benchmark.js";

type TokenAuth = (token: string) => Promise<unknown>;

async function requireAuth(request: FastifyRequest, reply: FastifyReply, authenticate: TokenAuth): Promise<boolean> {
  const token = bearer(request) ?? "";
  const identity = token ? await authenticate(token) : undefined;
  if (!identity) {
    await fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    return false;
  }
  return true;
}

/** Registers `GET/POST /api/pro/eval/benchmark` so Viper UI can run & inspect live efficiency/safety evals. */
export function registerEvalBenchmarkRoutes(app: FastifyInstance, authenticate: TokenAuth) {
  let lastReport: (BenchmarkSuiteReport & { readonly ranAt: string }) | null = null;

  app.get("/api/pro/eval/benchmark", async (request, reply) => {
    if (!(await requireAuth(request, reply, authenticate))) return;
    return { ok: true, report: lastReport };
  });

  app.post("/api/pro/eval/benchmark", async (request, reply) => {
    if (!(await requireAuth(request, reply, authenticate))) return;
    const report = await runBenchmarkSuite(createDefaultEfficiencyBenchmark());
    lastReport = { ...report, ranAt: new Date().toISOString() };
    return { ok: true, report: lastReport };
  });
}

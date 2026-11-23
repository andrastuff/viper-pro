import type { EngineHostOptions } from "viper-engine";
import { assertSchemaReady, createEngineHttpServer, createEngineWorker } from "viper-engine";
import type { DynamicModelManager } from "../models/dynamic.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

type Pool = Parameters<typeof assertSchemaReady>[0];

export interface ProEngineHostOptions extends EngineHostOptions {
  readonly modelManager: DynamicModelManager;
  /** Extra Pro HTTP routes (e.g. authenticated artifact downloads). */
  readonly routes?: (app: FastifyInstance) => void;
}

/** Served without a bearer token (engine publicRoutes): liveness and readiness carry no user data. */
export const PUBLIC_HOST_ROUTES = ["/health/live", "/health/ready"] as const;

const selection = z.object({ provider: z.string().max(40).optional(), model: z.string().max(128).optional(),
  effort: z.enum(["low", "medium", "high"]).optional() }).strict();

function registerRoutes(app: FastifyInstance, modelManager: DynamicModelManager, readiness: () => Promise<unknown>) {
  // Health is public through the engine's publicRoutes (see PUBLIC_HOST_ROUTES); model routes require a signed-in user.
  app.get("/health/live", async () => ({ status: "alive" }));
  app.get("/health/ready", async (_request, reply) => {
    const result = (await readiness()) as { ready: boolean };
    return reply.code(result.ready ? 200 : 503).send(result);
  });

  app.get("/api/v1/models", async (_request, reply) => {
    await modelManager.refreshCatalog();
    return reply.code(200).send(modelManager.getCatalog());
  });

  app.post("/api/v1/models", async (request, reply) => {
    const parsed = selection.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: "INVALID_REQUEST", message: "Invalid model selection" } });
    }
    const body = parsed.data;
    if ((body.provider?.trim().toLowerCase() || modelManager.getCatalog().current.provider) === "ollama") await modelManager.refreshCatalog(true);
    const result = modelManager.selectModel(body.provider, body.model, body.effort);
    if (!result.ok) {
      return reply.code(400).send({ error: { code: result.code, message: result.message } });
    }
    return reply.code(200).send({ ok: true, current: result.current });
  });
}

function createCloser(opts: {
  readonly app: FastifyInstance;
  readonly worker: ReturnType<typeof createEngineWorker>;
  readonly setDraining: () => void;
  readonly isWorkerFailed: () => boolean;
}) {
  let closing: Promise<void> | undefined;
  return () => {
    if (closing !== undefined) return closing;
    opts.setDraining();
    closing = (async () => {
      const results = await Promise.allSettled([opts.app.close(), opts.worker.stop()]);
      if (opts.isWorkerFailed() || results.some((r) => r.status === "rejected")) {
        throw new Error("Engine host shutdown failed");
      }
    })();
    return closing;
  };
}

function createReadiness(schemaCheck: () => Promise<unknown>, workerStatus: () => { phase: string }, isDraining: () => boolean) {
  return async () => {
    if (isDraining()) return { ready: false, code: "draining" };
    const worker = workerStatus();
    if (worker.phase !== "running") return { ready: false, code: "worker_unavailable" };
    try {
      await schemaCheck();
      return { ready: true, code: "ready" };
    } catch {
      return { ready: false, code: "database_unavailable" };
    }
  };
}

export async function startProEngineHost(pool: Pool, options: ProEngineHostOptions) {
  await assertSchemaReady(pool);
  const worker = createEngineWorker(pool, options.engine, { ...options.worker, schemaCheck: false });
  const app = createEngineHttpServer(pool, options.http);
  let draining = false;
  let workerFailed = false;

  const readiness = createReadiness(() => assertSchemaReady(pool), () => worker.status(), () => draining);
  registerRoutes(app, options.modelManager, readiness);
  options.routes?.(app);

  const close = createCloser({ app, worker, setDraining: () => { draining = true; }, isWorkerFailed: () => workerFailed });

  try {
    const address = await app.listen({ ...options.listen });
    worker.start();
    void worker.done.then(close, () => { workerFailed = true; return close(); });
    return Object.freeze({ address, close, done: worker.done, readiness, workerStatus: () => worker.status() });
  } catch (error) {
    await close().catch(() => undefined);
    throw error;
  }
}

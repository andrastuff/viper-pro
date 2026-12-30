import { agentRunModel, subAgentsEnabled } from "../agents/run-model.js";
import { registerAgentRoutes } from "../agents/routes.js";
import type { EngineHostOptions } from "viper-engine";
import { assertSchemaReady, createEngineHttpServer, createEngineWorker } from "viper-engine";
import type { DynamicModelManager } from "../models/dynamic.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { scopeFromAuthenticatedIdentity } from "viper-engine";
import { AuthStore } from "../auth/store.js";
import { modelIdentity, userModelSelection } from "../models/user-selection.js";
import { bearer, viaNetwork } from "../auth/http.js";
import { registerModelGuard } from "../auth/model-guard.js";
import { registerModelManagementRoutes } from "../models/routes.js";
import { PersistentAgentStore } from "../multi-agent/store.js";
import { agentScheduler } from "../multi-agent/scheduler.js";
import { registerPersistentAgentRoutes } from "../multi-agent/routes.js";
import { ScheduleStore, type DeliveryPayload } from "../multi-agent/schedules.js";
import { registerPersistentScheduleRoutes } from "../multi-agent/schedule-routes.js";
import type { ProPool } from "./database.js";
import { createProConversationTitler } from "./conversation-title.js";
import type { createAntigravityService } from "../models/antigravity/service.js";
import type { ChatGptService } from "../models/chatgpt/service.js";

type Pool = Parameters<typeof assertSchemaReady>[0];

export interface ProEngineHostOptions extends EngineHostOptions {
  readonly canManageModels?: (identity: import("viper-engine").AuthenticatedIdentity) => Promise<boolean> | boolean;
  readonly modelManager: DynamicModelManager;
  readonly antigravity?: ReturnType<typeof createAntigravityService>;
  readonly chatgpt?: ChatGptService;
  /** Agents built in Settings follow the owner's model. */
  readonly inheritModel?: import("../models/user-selection.js").UserSelectionOptions["inherit"];
  /** Extra Pro HTTP routes (e.g. authenticated artifact downloads). */
  readonly routes?: (app: FastifyInstance) => void;
  /** Optional proactive notification router for recurring persistent agent schedules. */
  readonly notifySchedule?: (payload: DeliveryPayload) => Promise<void>;
  /** Server-wide API key source switch (.env vs saved) for chat channels; model managers only. */
  readonly keySources?: import("../auth/key-source-admin.js").KeySourceAdmin;
}

/** Served without a bearer token (engine publicRoutes): liveness and readiness carry no user data. */
export const PUBLIC_HOST_ROUTES = ["/health/live", "/health/ready"] as const;

const selection = z.object({ provider: z.string().max(40).optional(), model: z.string().max(128).optional(),
  addModels: z.array(z.string().trim().min(1).max(128)).max(12).optional(),
  removeModels: z.array(z.string().trim().min(1).max(128)).max(12).optional(),
  effort: z.enum(["low", "medium", "high"]).optional() }).strict();

function registerRoutes(app: FastifyInstance, options: ProEngineHostOptions, preferences: ReturnType<typeof userModelSelection>, readiness: () => Promise<unknown>) {
  const { modelManager } = options;
  const identity = (request: Parameters<typeof bearer>[0]) => options.http.authenticate(bearer(request) ?? "");
  if (options.engine.resolveRunModel) registerModelGuard(app, async request => {
    const actor = await identity(request);
    if (!actor) return true;
    const selection = await preferences.current(scopeFromAuthenticatedIdentity(actor));
    if (selection.provider === "chatgpt" && (viaNetwork(request) || !bearer(request)?.startsWith("vps_"))) return false;
    if (selection.provider === "ollama") await modelManager.refreshCatalog();
    return preferences.isConfigured(scopeFromAuthenticatedIdentity(actor), selection.provider, selection.model);
  });
  // Health is public through the engine's publicRoutes (see PUBLIC_HOST_ROUTES); model routes require a signed-in user.
  app.get("/health/live", async () => ({ status: "alive" }));
  app.get("/health/ready", async (_request, reply) => {
    const result = (await readiness()) as { ready: boolean };
    return reply.code(result.ready ? 200 : 503).send(result);
  });

  app.get("/api/v1/models", async (request, reply) => {
    const actor = await identity(request);
    if (!actor) return reply.code(401).send();
    void modelManager.refreshCatalog().catch(() => undefined);
    return reply.code(200).send(await preferences.catalog(scopeFromAuthenticatedIdentity(actor)));
  });

  app.get("/api/v1/models/current", async (request, reply) => {
    const actor = await identity(request);
    if (!actor) return reply.code(401).send();
    return reply.send(await preferences.current(scopeFromAuthenticatedIdentity(actor)));
  });

  app.post("/api/v1/models", async (request, reply) => {
    const parsed = selection.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: "INVALID_REQUEST", message: "Invalid model selection" } });
    }
    const body = parsed.data;
    const actor = await identity(request);
    if (!actor) return reply.code(401).send();
    const result = await preferences.select(scopeFromAuthenticatedIdentity(actor), body);
    if (!result.ok) {
      return reply.code(400).send({ error: { code: result.code, message: result.message } });
    }
    return reply.code(200).send({ ok: true, current: result.current });
  });

  registerModelManagementRoutes(app, modelManager, preferences, identity, options.canManageModels);
  registerKeySourceRoutes(app, options, identity);
}

const keySourceBody = z.object({ provider: z.string().min(1).max(40), source: z.enum(["environment", "saved", "oauth"]) }).strict();

/** Telegram /model: read and switch where a provider's API key comes from. Owner/operator only (same gate as model management). */
function registerKeySourceRoutes(app: FastifyInstance, options: ProEngineHostOptions,
  identity: (request: Parameters<typeof bearer>[0]) => ReturnType<ProEngineHostOptions["http"]["authenticate"]>) {
  const admin = options.keySources;
  if (!admin) return;
  const allowed = async (request: Parameters<typeof bearer>[0]) => {
    const actor = await identity(request);
    if (!actor) return 401;
    return options.canManageModels && await options.canManageModels(actor) ? 200 : 403;
  };
  app.get("/api/v1/models/key-sources", async (request, reply) => {
    const status = await allowed(request);
    if (status !== 200) return reply.code(status).send({ error: { code: "ACCESS_DENIED", message: "Only the owner can see key sources." } });
    reply.header("Cache-Control", "private, no-store");
    return reply.send({ sources: await admin.list() });
  });
  app.post("/api/v1/models/key-source", async (request, reply) => {
    const parsed = keySourceBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: "INVALID_REQUEST", message: "Invalid key source" } });
    const status = await allowed(request);
    if (status !== 200) return reply.code(status).send({ error: { code: "ACCESS_DENIED", message: "Only the owner can switch key sources." } });
    const result = await admin.select(parsed.data.provider, parsed.data.source);
    if (!result.ok) return reply.code(400).send({ error: { code: "MODEL_KEY_REQUIRED", message: result.message } });
    return reply.send({ ok: true });
  });
}

function queuedResolver(pool: Pool, resolve: NonNullable<ProEngineHostOptions["engine"]["resolveRunModel"]>) {
  return async (pinned?: { provider: string; model: string }, runId?: string) => {
    if (pinned || !runId) return resolve(pinned);
    const result = await pool.query("SELECT payload FROM viper_engine.run_events WHERE run_id = $1 AND type = 'run.queued' ORDER BY sequence LIMIT 1", [runId]);
    const raw = (result.rows[0] as { payload?: unknown } | undefined)?.payload;
    const payload = typeof raw === "string" ? JSON.parse(raw) : raw;
    const queued = payload?.queuedModel;
    const model = modelIdentity(queued);
    if (queued !== undefined && !model) throw new Error("Invalid queued model identity");
    return resolve(model);
  };
}

function createCloser(opts: {
  readonly app: FastifyInstance;
  readonly worker: ReturnType<typeof createEngineWorker>;
  readonly setDraining: () => void;
  readonly isWorkerFailed: () => boolean;
  readonly stopScheduler: () => Promise<void>;
}) {
  let closing: Promise<void> | undefined;
  return () => {
    if (closing !== undefined) return closing;
    opts.setDraining();
    closing = (async () => {
      const results = await Promise.allSettled([opts.app.close(), opts.worker.stop(), opts.stopScheduler()]);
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

export async function startProEngineHost(pool: ProPool, options: ProEngineHostOptions) {
  await assertSchemaReady(pool);
  const preferences = userModelSelection(new AuthStore(pool), options.modelManager, options.antigravity, options.chatgpt,
    { cacheTtlMs: 45_000, ...(options.inheritModel ? { inherit: options.inheritModel } : {}) });
  void options.modelManager.refreshCatalog().catch(() => undefined);
  const resolve = options.engine.resolveRunModel;
  const inbox = new PersistentAgentStore(pool);
  const schedules = new ScheduleStore(pool);
  const resolveScheduleModel = async (scope: Parameters<typeof inbox.submit>[0]) => {
    if (!resolve) return { provider: engine.model.provider, model: engine.model.model };
    const selection = await preferences.current(scope);
    if (selection.provider === "chatgpt") return undefined;
    return await preferences.isConfigured(scope, selection.provider, selection.model) ? selection : undefined;
  };
  const periodic = {
    enqueueDue: () => schedules.enqueueDue(inbox, resolveScheduleModel),
    deliverCompleted: () => options.notifySchedule ? schedules.deliverCompleted(options.notifySchedule) : Promise.resolve(0),
  };
  const scheduler = agentScheduler(inbox, () => console.error(JSON.stringify({ event: "persistent_agent_scheduler_failed" })), periodic);
  const isolate: NonNullable<ProEngineHostOptions["engine"]["isolatedTask"]> = async (scope, checkpoint) =>
    await inbox.instructions(scope, checkpoint.run.conversationId, checkpoint.run.id) ?? await options.engine.isolatedTask?.(scope, checkpoint);
  const configured = { ...options.engine, isolatedTask: isolate };
  const engine = resolve ? { ...configured, resolveRunModel: agentRunModel(pool, queuedResolver(pool, resolve),
    () => options.modelManager.getCatalog().providers) } : configured;
  const worker = createEngineWorker(pool, engine, {
    // A step that keeps throwing ends the run (and tells the chat) after about 9 minutes instead of 1.5 hours.
    maxDeliveryFailures: 10, ...options.worker, schemaCheck: false });
  const titleConversation = options.http.titleConversation ?? createProConversationTitler({
    defaultModel: options.engine.model,
    ...(resolve ? { resolveRunModel: resolve } : {}),
    currentSelection: preferences.current,
  });
  const app = createEngineHttpServer(pool, { ...options.http, queuedModel: preferences.current, titleConversation });
  let draining = false;
  let workerFailed = false;

  const readiness = createReadiness(() => assertSchemaReady(pool), () => worker.status(), () => draining);
  registerRoutes(app, options, preferences, readiness);
  registerAgentRoutes(app, pool, request => options.http.authenticate(bearer(request) ?? ""), () => subAgentsEnabled());
  registerPersistentAgentRoutes(app, { store: inbox, identify: request => options.http.authenticate(bearer(request) ?? ""),
    model: resolveScheduleModel, queued: scheduler.tick });
  registerPersistentScheduleRoutes(app, { schedules, identify: request => options.http.authenticate(bearer(request) ?? "") });
  options.routes?.(app);

  const close = createCloser({ app, worker, setDraining: () => { draining = true; }, isWorkerFailed: () => workerFailed,
    stopScheduler: scheduler.stop });

  try {
    const address = await app.listen({ ...options.listen });
    worker.start();
    scheduler.start();
    void worker.done.then(close, () => { workerFailed = true; return close(); });
    return Object.freeze({ address, close, done: worker.done, readiness, workerStatus: () => worker.status() });
  } catch (error) {
    await close().catch(() => undefined);
    throw error;
  }
}

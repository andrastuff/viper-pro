import type { FastifyInstance, FastifyRequest } from "fastify";
import { scopeFromAuthenticatedIdentity, type AuthenticatedIdentity } from "viper-engine";
import { z } from "zod";
import { getRawModelsConfig, saveRawModelsConfig } from "./config-store.js";
import type { DynamicModelManager } from "./dynamic.js";
import { isProvider, type Provider } from "./providers.js";
import { syncProviderModels } from "./sync.js";
import type { userModelSelection } from "./user-selection.js";

const configInput = z.object({ config: z.string().max(65536) }).strict();
const syncInput = z.object({ provider: z.string().max(40).optional() }).strict();

type Prefs = ReturnType<typeof userModelSelection>;
type AuthFn = (request: FastifyRequest) => Promise<AuthenticatedIdentity | null | undefined>;
type AdminFn = (actor: AuthenticatedIdentity) => Promise<boolean> | boolean;

async function handleGetConfig(request: FastifyRequest, reply: import("fastify").FastifyReply, auth: AuthFn) {
  const actor = await auth(request);
  if (!actor) return reply.code(401).send();
  return reply.code(200).send({ config: getRawModelsConfig() });
}

async function handlePutConfig(
  request: FastifyRequest,
  reply: import("fastify").FastifyReply,
  auth: AuthFn,
  manager: DynamicModelManager,
  prefs: Prefs,
  admin: AdminFn,
) {
  const actor = await auth(request);
  if (!actor) return reply.code(401).send();
  if (!await admin(actor)) return reply.code(403).send({ error: { code: "FORBIDDEN", message: "Operator access required" } });
  const parsed = configInput.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: { code: "INVALID_REQUEST", message: "Payload JSON konfigurasi tidak valid" } });
  }
  try {
    await saveRawModelsConfig(parsed.data.config);
    await manager.refreshCatalog(true);
    const scope = scopeFromAuthenticatedIdentity(actor);
    const catalog = await prefs.catalog(scope, true);
    return reply.code(200).send({ ok: true, message: "Konfigurasi model berhasil disimpan", catalog });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Gagal menyimpan konfigurasi model";
    return reply.code(400).send({ error: { code: "CONFIG_ERROR", message: msg } });
  }
}

async function runSync(provider?: string) {
  if (provider && isProvider(provider)) {
    return syncProviderModels(provider);
  }
  const providers: Provider[] = ["anthropic", "gemini", "openai", "qwen", "deepseek"];
  let totalCount = 0;
  const allModels: import("./config-store.js").CustomModelItem[] = [];
  for (const prov of providers) {
    try {
      const res = await syncProviderModels(prov);
      totalCount += res.count;
      allModels.push(...res.models);
    } catch {
      // Skip providers without configured keys
    }
  }
  return { ok: true, count: totalCount, models: allModels };
}

async function handleSync(
  request: FastifyRequest,
  reply: import("fastify").FastifyReply,
  auth: AuthFn,
  manager: DynamicModelManager,
  prefs: Prefs,
  admin: AdminFn,
) {
  const actor = await auth(request);
  if (!actor) return reply.code(401).send();
  if (!await admin(actor)) return reply.code(403).send({ error: { code: "FORBIDDEN", message: "Operator access required" } });
  const parsed = syncInput.safeParse(request.body ?? {});
  if (!parsed.success) {
    return reply.code(400).send({ error: { code: "INVALID_REQUEST", message: "Parameter provider tidak valid" } });
  }
  try {
    const res = await runSync(parsed.data.provider);
    await manager.refreshCatalog(true);
    const scope = scopeFromAuthenticatedIdentity(actor);
    const catalog = await prefs.catalog(scope, true);
    const names = (res.models ?? []).map((m: { name?: string; id?: string }) => m.name || m.id).join(", ");
    const message = names ? `Berhasil menyinkronkan ${res.count} model: ${names}` : `Berhasil menyinkronkan ${res.count} model dari provider API`;
    return reply.code(200).send({
      ok: true,
      message,
      count: res.count,
      models: res.models,
      catalog,
    });
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Gagal menyinkronkan model dari API";
    return reply.code(400).send({ error: { code: "SYNC_ERROR", message: msg } });
  }
}

export function registerModelManagementRoutes(
  app: FastifyInstance,
  manager: DynamicModelManager,
  prefs: Prefs,
  auth: AuthFn,
  admin: AdminFn = () => false,
) {
  app.get("/api/v1/models/config", async (request, reply) => handleGetConfig(request, reply, auth));
  app.put("/api/v1/models/config", async (request, reply) => handlePutConfig(request, reply, auth, manager, prefs, admin));
  app.post("/api/v1/models/sync", async (request, reply) => handleSync(request, reply, auth, manager, prefs, admin));
}

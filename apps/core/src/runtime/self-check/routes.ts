import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { scopeFromAuthenticatedIdentity, type EngineHttpOptions } from "viper-engine";
import { z } from "zod";
import { bearer, fail } from "../../auth/http.js";
import { scopeKey } from "../../workspace/access.js";
import { sharedSelfCheck } from "./gate.js";

/** Settings > Self-check: the owner audits what Viper noticed about itself. Account-scoped; newest first. */
const path = "/api/pro/self-check";
const idParam = z.object({ id: z.uuid() });
interface Deps { readonly authenticate: EngineHttpOptions["authenticate"] }

async function keyOf(deps: Deps, request: FastifyRequest, reply: FastifyReply) {
  reply.header("Cache-Control", "private, no-store");
  const token = bearer(request);
  const identity = token ? await deps.authenticate(token).catch(() => undefined) : undefined;
  if (!identity) { fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again."); return; }
  return scopeKey(scopeFromAuthenticatedIdentity(identity));
}

export function registerSelfCheckRoutes(app: FastifyInstance, deps: Deps) {
  app.get(path, async (request, reply) => {
    const key = await keyOf(deps, request, reply); if (!key) return;
    const ledger = sharedSelfCheck().ledger;
    const anomalies = [...ledger.list(key)].reverse()
      .map(({ scopeKey: _omit, ...item }) => item);
    return { anomalies, open: anomalies.filter(item => item.resolvedAt === undefined).length,
      ...(ledger.appVersion ? { currentVersion: ledger.appVersion } : {}) };
  });
  app.post(`${path}/:id/resolve`, async (request, reply) => {
    const key = await keyOf(deps, request, reply); if (!key) return;
    const id = idParam.safeParse(request.params);
    if (!id.success) return fail(reply, 400, "INVALID_INPUT", "Invalid anomaly id.");
    const changed = sharedSelfCheck().ledger.resolve(key, id.data.id);
    return changed === 0 ? fail(reply, 404, "NOT_FOUND", "Anomaly not found or already resolved.") : { resolved: changed };
  });
  app.post(`${path}/resolve-all`, async (request, reply) => {
    const key = await keyOf(deps, request, reply); if (!key) return;
    return { resolved: sharedSelfCheck().ledger.resolve(key) };
  });
}

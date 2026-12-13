import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { scopeFromAuthenticatedIdentity, type EngineHttpOptions } from "viper-engine";
import { z } from "zod";
import { bearer, fail } from "../auth/http.js";
import { FollowupError, type FollowupStore } from "./store.js";

/** Chat UI: which follow-ups of the open conversation are waiting or running (spinner card), and cancelling one. Owner-scoped. */
const path = "/api/pro/followups";
const listQuery = z.object({ conversationId: z.string().min(1).max(128) }).strict();
const idParam = z.object({ id: z.uuid() });
interface Deps { readonly store: FollowupStore; readonly authenticate: EngineHttpOptions["authenticate"] }

async function scopeOf(deps: Deps, request: FastifyRequest, reply: FastifyReply) {
  reply.header("Cache-Control", "private, no-store");
  const token = bearer(request);
  const identity = token ? await deps.authenticate(token).catch(() => undefined) : undefined;
  if (!identity) { fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again."); return; }
  return scopeFromAuthenticatedIdentity(identity);
}

function failed(reply: FastifyReply, error: unknown) {
  if (error instanceof FollowupError) {
    const status = error.code === "not_found" ? 404 : error.code === "unavailable" ? 503 : 400;
    return fail(reply, status, error.code.toUpperCase(), error.message);
  }
  throw error;
}

export function registerFollowupRoutes(app: FastifyInstance, deps: Deps) {
  // Telegram /jadwal: every pending follow-up of this account across conversations, soonest first.
  app.get(`${path}/pending`, async (request, reply) => {
    const scope = await scopeOf(deps, request, reply); if (!scope) return;
    try {
      const rows = await deps.store.list(scope, 20, "pending");
      return { followups: [...rows].sort((a, b) => a.dueAt.localeCompare(b.dueAt)) };
    } catch (error) { return failed(reply, error); }
  });
  app.get(path, async (request, reply) => {
    const scope = await scopeOf(deps, request, reply); if (!scope) return;
    const query = listQuery.safeParse(request.query);
    if (!query.success) return fail(reply, 400, "INVALID_INPUT", "conversationId is required.");
    try { return { followups: await deps.store.activeForConversation(scope, query.data.conversationId) }; }
    catch (error) { return failed(reply, error); }
  });
  app.post(`${path}/:id/cancel`, async (request, reply) => {
    const scope = await scopeOf(deps, request, reply); if (!scope) return;
    const id = idParam.safeParse(request.params);
    if (!id.success) return fail(reply, 400, "INVALID_INPUT", "Invalid follow-up id.");
    try { return { followup: await deps.store.cancel(scope, id.data.id) }; }
    catch (error) { return failed(reply, error); }
  });
}

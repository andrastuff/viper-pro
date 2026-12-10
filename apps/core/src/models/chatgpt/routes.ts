import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { bearer, fail, viaNetwork } from "../../auth/http.js";
import type { AuthStore, Account } from "../../auth/store.js";
import type { ChatGptService } from "./service.js";
import { z } from "zod";

interface Deps { readonly accounts: Pick<AuthStore, "identify">; readonly service: ChatGptService; readonly appId: string }
type Action = (account: Account, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

function session(deps: Deps, action: Action) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "private, no-store");
    const token = bearer(request) ?? "", account = await deps.accounts.identify(token);
    const onboardingOwner = Boolean(account && !account.onboarded && account.role === "owner" && token.startsWith("vps_"));
    if (!account || (!account.onboarded && !onboardingOwner)) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    if (!token.startsWith("vps_")) return fail(reply, 403, "SESSION_REQUIRED", "Browser session required.");
    return action(account, request, reply);
  };
}

function scope(account: Account, appId: string) {
  return scopeFromAuthenticatedIdentity({ actorId: parseId("actor", account.actorId), appId: parseId("app", appId) });
}

export function registerChatGptRoutes(app: FastifyInstance, deps: Deps) {
  const base = "/api/pro/integrations/chatgpt";
  app.get(base, session(deps, async account => deps.service.status(scope(account, deps.appId))));
  app.post(`${base}/connect`, session(deps, async (account, request, reply) => {
    if (viaNetwork(request)) return fail(reply, 403, "LOCAL_ONLY", "Connect from the machine running Viper.");
    const body = z.object({ add: z.boolean().optional(), label: z.string().trim().max(80).optional() }).strict().safeParse(request.body ?? {});
    if (!body.success) return fail(reply, 400, "INVALID_REQUEST", "Invalid connection request.");
    try { return { url: await deps.service.start(scope(account, deps.appId), body.data.add === true, body.data.label) }; }
    catch { return fail(reply, 400, "CHATGPT_CONNECT_FAILED", "Could not start ChatGPT sign-in."); }
  }));
  app.post(`${base}/select`, session(deps, async (account, request, reply) => {
    const body = z.object({ id: z.string().min(1).max(36) }).strict().safeParse(request.body);
    if (!body.success) return fail(reply, 400, "INVALID_REQUEST", "Invalid connection.");
    try { await deps.service.select(scope(account, deps.appId), body.data.id); return { ok: true }; }
    catch { return fail(reply, 400, "CHATGPT_SELECT_FAILED", "Connection unavailable."); }
  }));
  app.post(`${base}/cancel`, session(deps, async account => ({ cancelled: await deps.service.cancel(scope(account, deps.appId)) })));
  app.post(`${base}/disconnect`, session(deps, async account => ({ revoked: await deps.service.disconnect(scope(account, deps.appId)) })));
  app.post(`${base}/welcome`, session(deps, async (account, _request, reply) => {
    try { await deps.service.acknowledgeWelcome(scope(account, deps.appId)); return { ok: true }; }
    catch { return fail(reply, 409, "CHATGPT_NOT_CONNECTED", "Connect ChatGPT first."); }
  }));
}

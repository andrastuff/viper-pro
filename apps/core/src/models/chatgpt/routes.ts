import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { parseId, scopeFromAuthenticatedIdentity } from "viper-engine";
import { bearer, fail, viaNetwork } from "../../auth/http.js";
import type { AuthStore, Account } from "../../auth/store.js";
import type { ChatGptService } from "./service.js";

interface Deps { readonly accounts: Pick<AuthStore, "identify">; readonly service: ChatGptService; readonly appId: string }
type Action = (account: Account, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

function session(deps: Deps, action: Action) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "private, no-store");
    const token = bearer(request) ?? "", account = await deps.accounts.identify(token);
    if (!account?.onboarded) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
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
    try { return { url: await deps.service.start(scope(account, deps.appId)) }; }
    catch { return fail(reply, 400, "CHATGPT_CONNECT_FAILED", "Could not start ChatGPT sign-in."); }
  }));
  app.post(`${base}/disconnect`, session(deps, async account => ({ revoked: await deps.service.disconnect(scope(account, deps.appId)) })));
  app.post(`${base}/welcome`, session(deps, async (account, _request, reply) => {
    try { await deps.service.acknowledgeWelcome(scope(account, deps.appId)); return { ok: true }; }
    catch { return fail(reply, 409, "CHATGPT_NOT_CONNECTED", "Connect ChatGPT first."); }
  }));
}

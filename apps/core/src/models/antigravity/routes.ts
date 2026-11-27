import { parseId, scopeFromAuthenticatedIdentity, type TrustedScope } from "viper-engine";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { bearer, fail, viaNetwork } from "../../auth/http.js";
import type { Account, AuthStore } from "../../auth/store.js";
import type { AntigravityTokenStore } from "./token-store.js";
import { readLocalIdeRefreshToken } from "./ide.js";

interface Deps {
  readonly accounts: Pick<AuthStore, "identify">;
  readonly tokens: Pick<AntigravityTokenStore, "save" | "load" | "remove">;
  readonly appId: string;
  readonly verify: (scope: TrustedScope, refreshToken: string) => Promise<readonly string[]>;
  readonly readLocal?: () => string;
}

function authorized(deps: Deps, action: (account: Account, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header("Cache-Control", "private, no-store");
    const token = bearer(request) ?? "", account = await deps.accounts.identify(token);
    if (!account?.onboarded) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    if (!token.startsWith("vps_") || account.role !== "owner") return fail(reply, 403, "OWNER_SESSION_REQUIRED", "Owner browser session required.");
    return action(account, request, reply);
  };
}

function scope(account: Account, appId: string) {
  return scopeFromAuthenticatedIdentity({ actorId: parseId("actor", account.actorId), appId: parseId("app", appId) });
}

/** Local import never accepts a path or token supplied by the browser. */
export function registerAntigravityRoutes(app: FastifyInstance, deps: Deps) {
  const base = "/api/pro/integrations/antigravity";
  app.get(base, authorized(deps, async account => ({ credentialSaved: Boolean(await deps.tokens.load(scope(account, deps.appId))) })));
  app.post(`${base}/connect-local`, authorized(deps, async (account, request, reply) => {
    if (viaNetwork(request)) return fail(reply, 403, "LOCAL_ONLY", "Connect the IDE from this machine.");
    try {
      const token = (deps.readLocal ?? readLocalIdeRefreshToken)();
      const identity = scope(account, deps.appId);
      const models = await deps.verify(identity, token);
      if (!models.length) throw new Error("Antigravity has no available models");
      await deps.tokens.save(identity, token);
      return { credentialSaved: true, models };
    } catch { return fail(reply, 400, "ANTIGRAVITY_CONNECT_FAILED", "Antigravity IDE session could not be imported."); }
  }));
  app.post(`${base}/disconnect`, authorized(deps, async account => {
    await deps.tokens.remove(scope(account, deps.appId)); return { credentialSaved: false };
  }));
}

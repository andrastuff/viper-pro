import { parseId, scopeFromAuthenticatedIdentity, type TrustedScope } from "viper-engine";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { bearer, fail, viaNetwork } from "../../auth/http.js";
import type { Account, AuthStore } from "../../auth/store.js";
import type { AntigravityTokenStore } from "./token-store.js";
import type { AntigravityClient } from "./client.js";
import { readLocalIdeRefreshToken } from "./ide.js";
import { lookupGoogleEmail, startAntigravityLogin } from "./oauth-flow.js";
import { sharedRateLimitTracker } from "../rate-limit-tracker.js";
import { AntigravityCoordination } from "./coordination.js";

interface OAuthClient { readonly clientId: string; readonly clientSecret: string }
type LoginAttempt = Awaited<ReturnType<typeof startAntigravityLogin>>;

interface Deps {
  readonly accounts: Pick<AuthStore, "identify">;
  readonly tokens: Pick<AntigravityTokenStore, "save" | "load" | "remove"> & Partial<Pick<AntigravityTokenStore, "status">>;
  readonly appId: string;
  readonly verify: (scope: TrustedScope, refreshToken: string) => Promise<readonly string[]>;
  readonly client?: Pick<AntigravityClient, "modelsWithQuota">;
  readonly readLocal?: () => string;
  readonly resolveClient?: () => Promise<OAuthClient>;
  readonly startLogin?: typeof startAntigravityLogin;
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

async function readTokenStatus(deps: Deps, target: TrustedScope) {
  if (deps.tokens.status) return deps.tokens.status(target);
  return { connected: Boolean(await deps.tokens.load(target)) };
}

async function resolveEmail(refreshToken: string, resolveClient?: () => Promise<OAuthClient>): Promise<string | undefined> {
  if (!resolveClient) return undefined;
  try {
    const oauth = await resolveClient();
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: oauth.clientId, client_secret: oauth.clientSecret }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return undefined;
    const data = (await res.json()) as { access_token?: unknown };
    return typeof data.access_token === "string" ? await lookupGoogleEmail(data.access_token) : undefined;
  } catch { return undefined; }
}

type ModelQuotas = Record<string, { remainingPercent?: number; resetAt?: number }>;

/** Per-model remaining quota in percent. Non-fatal when Google's API is temporarily unreachable: the status is just shown without it. */
async function readQuotas(deps: Deps, identity: TrustedScope): Promise<ModelQuotas | undefined> {
  if (!deps.client?.modelsWithQuota) return undefined;
  try {
    const res = await deps.client.modelsWithQuota(identity);
    const modelQuotas: ModelQuotas = {};
    for (const [id, q] of res.quotas.entries()) {
      modelQuotas[id] = {
        ...(q.remainingFraction !== undefined ? { remainingPercent: Math.round(q.remainingFraction * 100) } : {}),
        ...(q.resetAt !== undefined ? { resetAt: q.resetAt } : {}),
      };
    }
    return modelQuotas;
  } catch {
    return undefined;
  }
}

async function connectionStatus(deps: Deps, attempts: ReadonlyMap<string, LoginAttempt>, account: Account) {
  const identity = scope(account, deps.appId);
  const info = await readTokenStatus(deps, identity);
  const attempt = attempts.get(account.actorId)?.status() ?? "idle";
  const modelQuotas = info.connected ? await readQuotas(deps, identity) : undefined;
  return {
    credentialSaved: info.connected,
    ...(info.email ? { email: info.email } : {}),
    attempt,
    ...(modelQuotas ? { modelQuotas } : {}),
  };
}

/** Local import or direct loopback Google OAuth never accepts a path or token supplied by the browser. */
export function registerAntigravityRoutes(app: FastifyInstance, deps: Deps) {
  const base = "/api/pro/integrations/antigravity";
  const attempts = new Map<string, LoginAttempt>();
  const coordination = new AntigravityCoordination();
  const closeAttempt = (actorId: string) => { attempts.get(actorId)?.close(); attempts.delete(actorId); };

  app.get(base, authorized(deps, account => connectionStatus(deps, attempts, account)));

  app.post(`${base}/connect`, authorized(deps, async (account, request, reply) => {
    if (viaNetwork(request)) return fail(reply, 403, "LOCAL_ONLY", "Connect from the machine running Viper.");
    if (!deps.resolveClient) return fail(reply, 400, "ANTIGRAVITY_CONNECT_FAILED", "Antigravity OAuth client unavailable.");
    const revision = coordination.begin(account.actorId);
    closeAttempt(account.actorId);
    try {
      const oauth = await deps.resolveClient();
      const identity = scope(account, deps.appId);
      const login = await (deps.startLogin ?? startAntigravityLogin)({
        clientId: oauth.clientId,
        clientSecret: oauth.clientSecret,
        onConnected: async ({ refreshToken, email }) => {
          const models = await deps.verify(identity, refreshToken);
          if (!models.length) throw new Error("Antigravity has no available models");
          await coordination.commit(account.actorId, revision, async () => {
            await deps.tokens.save(identity, refreshToken, email);
            sharedRateLimitTracker.clear("antigravity");
          });
        },
      });
      if (!coordination.current(account.actorId, revision)) { login.close(); throw new Error("Antigravity connection attempt superseded"); }
      attempts.set(account.actorId, login);
      return { credentialSaved: false, url: login.url, attempt: login.status() };
    } catch { return fail(reply, 400, "ANTIGRAVITY_CONNECT_FAILED", "Could not start Google sign-in for Antigravity."); }
  }));

  registerCredentialRoutes(app, deps, coordination, closeAttempt);
}

function registerCredentialRoutes(app: FastifyInstance, deps: Deps, coordination: AntigravityCoordination, closeAttempt: (actorId: string) => void) {
  const base = "/api/pro/integrations/antigravity";
  app.post(`${base}/connect-local`, authorized(deps, async (account, request, reply) => {
    if (viaNetwork(request)) return fail(reply, 403, "LOCAL_ONLY", "Connect the IDE from this machine.");
    const revision = coordination.begin(account.actorId);
    closeAttempt(account.actorId);
    try {
      const token = (deps.readLocal ?? readLocalIdeRefreshToken)();
      const identity = scope(account, deps.appId);
      const models = await deps.verify(identity, token);
      if (!models.length) throw new Error("Antigravity has no available models");
      const email = await resolveEmail(token, deps.resolveClient);
      await coordination.commit(account.actorId, revision, async () => {
        await deps.tokens.save(identity, token, email);
        sharedRateLimitTracker.clear("antigravity");
      });
      return { credentialSaved: true, ...(email ? { email } : {}), models };
    } catch { return fail(reply, 400, "ANTIGRAVITY_CONNECT_FAILED", "Antigravity IDE session could not be imported."); }
  }));

  app.post(`${base}/disconnect`, authorized(deps, async account => {
    coordination.begin(account.actorId);
    closeAttempt(account.actorId);
    await coordination.run(account.actorId, async () => {
      await deps.tokens.remove(scope(account, deps.appId));
      sharedRateLimitTracker.clear("antigravity");
    });
    return { credentialSaved: false, attempt: "idle" };
  }));
}

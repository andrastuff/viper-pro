import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { verifyPassword } from "./crypto.js";
import { bearer, checkModel, fail, issues, modelInput, publicAccount, type AuthRouteDeps } from "./http.js";
import { keyStatus, storeKey } from "./model-keys.js";
import { TERMS_VERSION } from "./onboarding-routes.js";
import type { Account } from "./store.js";

/**
 * Settings of the signed-in account (PLAN-AUTH-ONBOARDING): profile, password, API tokens, AI model and the risk
 * acknowledgement. Not public: the engine already refused anyone who is not an onboarded account. Password and token
 * management additionally require a browser session (vps_): an agent holding an API token cannot change the password
 * or mint itself new tokens.
 */
const profileBody = z.object({ displayName: z.string().trim().min(1).max(80) }).strict();
const passwordBody = z.object({ currentPassword: z.string().max(200), newPassword: z.string().min(8, "at least 8 characters").max(200) }).strict();
const tokenBody = z.object({ label: z.string().trim().regex(/^[\w .-]{1,60}$/, "1-60 letters, digits, space, . _ -") }).strict();
const termsBody = z.object({ version: z.literal(TERMS_VERSION) }).strict();

type Handler = (account: Account, request: FastifyRequest, reply: FastifyReply, token: string) => Promise<unknown>;

/** Resolves the account behind the bearer; `sessionOnly` refuses API tokens for sensitive changes. */
function withAccount(deps: AuthRouteDeps, handler: Handler, sessionOnly = false) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = bearer(request) ?? "";
    const account = await deps.store.identify(token);
    if (!account?.onboarded) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    if (sessionOnly && !token.startsWith("vps_")) return fail(reply, 403, "SESSION_REQUIRED", "Only a signed-in browser session can do this.");
    return handler(account, request, reply, token);
  };
}

export function registerAccountRoutes(app: FastifyInstance, deps: AuthRouteDeps) {
  app.get("/api/pro/account", withAccount(deps, async (account) => accountView(account, deps)));
  app.patch("/api/pro/account", withAccount(deps, async (account, request, reply) => {
    const body = profileBody.safeParse(request.body);
    if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
    await deps.store.setDisplayName(account.id, body.data.displayName);
    return { account: { ...publicAccount(account), displayName: body.data.displayName.trim() } };
  }));
  app.post("/api/pro/account/password", withAccount(deps, changePassword(deps), true));
  app.get("/api/pro/account/tokens", withAccount(deps, async (account) => ({ tokens: await deps.store.apiTokens(account.id) }), true));
  app.post("/api/pro/account/tokens", withAccount(deps, async (account, request, reply) => {
    const body = tokenBody.safeParse(request.body);
    if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
    const issued = await deps.store.issue(account.id, "api", body.data.label);
    return { token: issued.token, label: body.data.label }; // shown once; only its hash is stored
  }, true));
  app.delete("/api/pro/account/tokens/:id", withAccount(deps, async (account, request, reply) => {
    const { id } = request.params as { id?: string };
    return (await deps.store.revokeApiToken(account.id, id ?? "")) ? reply.code(204).send() : fail(reply, 404, "NOT_FOUND", "No active token with this id.");
  }, true));
  app.post("/api/pro/account/terms", withAccount(deps, async (account, request, reply) => {
    if (!termsBody.safeParse(request.body).success) return fail(reply, 400, "INVALID_INPUT", "Accept the current version.");
    await deps.store.saveSetting(`terms.${account.id}`, JSON.stringify({ version: TERMS_VERSION, acceptedAt: new Date().toISOString() }));
    return { terms: { version: TERMS_VERSION, accepted: true } };
  }));
  app.post("/api/pro/account/model", withAccount(deps, changeModel(deps)));
  registerSessionRoutes(app, deps);
}

/** Signed-in browsers: list, sign out one, sign out all others (the current one signs out through logout). */
function registerSessionRoutes(app: FastifyInstance, deps: AuthRouteDeps) {
  app.get("/api/pro/account/sessions", withAccount(deps, async (account, _request, _reply, token) =>
    ({ sessions: await deps.store.sessions(account.id, token) }), true));
  app.delete("/api/pro/account/sessions/:id", withAccount(deps, async (account, request, reply, token) => {
    const { id } = request.params as { id?: string };
    return (await deps.store.revokeSession(account.id, id ?? "", token)) ? reply.code(204).send() : fail(reply, 404, "NOT_FOUND", "No other active session with this id.");
  }, true));
  app.post("/api/pro/account/sessions/revoke-others", withAccount(deps, async (account, _request, _reply, token) =>
    ({ revoked: await deps.store.revokeOtherSessions(account.id, token) }), true));
}

async function accountView(account: Account, deps: AuthRouteDeps) {
  const raw = await deps.store.setting(`terms.${account.id}`);
  const accepted = raw ? (JSON.parse(raw) as { version?: string; acceptedAt?: string }) : null;
  await deps.models.refreshCatalog?.();
  const catalog = deps.models.getCatalog();
  return { account: publicAccount(account),
    terms: { version: TERMS_VERSION, accepted: accepted?.version === TERMS_VERSION, acceptedAt: accepted?.acceptedAt ?? null },
    model: { current: catalog.current, configured: deps.models.configured(), keys: keyStatus(),
      providers: catalog.providers,
      efforts: catalog.efforts.map(e => ({ id: e.id, name: e.name })) },
    about: { database: deps.database, python: deps.python } };
}

function changePassword(deps: AuthRouteDeps): Handler {
  return async (account, request, reply, token) => {
    const body = passwordBody.safeParse(request.body);
    if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
    const keys = [`password:${account.id}`];
    if (deps.limiter.retryAfter(keys) > 0) return fail(reply, 429, "TOO_MANY_ATTEMPTS", "Too many wrong passwords. Try again later.");
    if (!(await verifyPassword(body.data.currentPassword, account.passwordHash))) {
      deps.limiter.fail(keys);
      return fail(reply, 400, "WRONG_PASSWORD", "The current password is wrong.");
    }
    await deps.store.setPassword(account.id, body.data.newPassword, token); // other browser sessions are signed out
    return { changed: true };
  };
}

function changeModel(deps: AuthRouteDeps): Handler {
  return async (account, request, reply) => {
    if (account.role !== "owner") return fail(reply, 403, "ACCESS_DENIED", "Only the owner can change server model settings.");
    const body = modelInput.extend({ keyOnly: z.literal(true).optional() }).safeParse(request.body);
    if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
    if (body.data.keyOnly && !body.data.apiKey) return fail(reply, 400, "INVALID_INPUT", "Enter an API key.");
    const model = await checkModel(body.data, deps, body.data.keyOnly);
    if ("error" in model) return fail(reply, 400, model.error, model.message);
    if (body.data.apiKey) await storeKey(deps.store, deps.box, model.provider, body.data.apiKey);
    if (body.data.keyOnly) return { current: deps.models.getCatalog().current };
    return modelSelectionResponse(reply, deps.models.selectModel(model.provider, body.data.model, body.data.effort));
  };
}

function modelSelectionResponse(reply: FastifyReply, selected: ReturnType<AuthRouteDeps["models"]["selectModel"]>) {
  if (!selected.ok) return fail(reply, 400, selected.code ?? "INVALID_MODEL", selected.message ?? "The model could not be selected.");
  return { current: selected.current };
}

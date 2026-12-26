import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { verifyPassword } from "./crypto.js";
import { bearer, checkModel, fail, issues, modelInput, publicAccount, type AuthRouteDeps } from "./http.js";
import { keySources, keyStatus, selectKeySource, storeKey, type KeySource } from "./model-keys.js";
import {
  detectInput,
  detectModelsForRequest,
  enrichCatalogForAccount,
  readConfiguredEndpoints,
  saveEndpointIfProvided,
  syncClaudeBridgeForSource,
} from "./model-detect.js";
import { hideUnconfiguredModels } from "../models/catalog.js";
import { TERMS_VERSION } from "./onboarding-routes.js";
import type { Account } from "./store.js";
import type { Provider } from "../models/providers.js";
import { pickPreferredQwenModel } from "../models/qwen-catalog.js";
import { syncProviderModels } from "../models/sync.js";
import type { ApprovalView } from "viper-engine";
import { riskyApproval } from "../runtime/risky-approval.js";
import { accountApprovalMode, approvalModeKey, APPROVAL_MODE_ROUTE } from "./approval-mode.js";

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
  app.post("/api/pro/account/model/detect", withAccount(deps, detectAccountModel(deps)));
  registerSessionRoutes(app, deps);
  registerApprovalModeRoutes(app, deps);
}

const approvalCheckBody = z.object({
  arguments: z.record(z.string(), z.unknown()),
  tool: z.object({ name: z.string().max(200), serverId: z.string().max(400), connectionId: z.string().max(400) }),
});

const approvalModeBody = z.object({ mode: z.enum(["ask", "ask_risky", "always_allow"]), initialize: z.literal(true).optional() }).strict();

function registerApprovalModeRoutes(app: FastifyInstance, deps: AuthRouteDeps) {
  const { store } = deps;
  app.get(APPROVAL_MODE_ROUTE, withAccount(deps, async account => accountApprovalMode(store, account.id)));
  // "Standar" mode: the browser asks here, so Web and Telegram share one definition of what is risky.
  app.post(`${APPROVAL_MODE_ROUTE}/check`, withAccount(deps, async (account, request, reply) => {
    const body = approvalCheckBody.safeParse(request.body);
    if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
    const { mode } = await accountApprovalMode(store, account.id);
    const approval = { arguments: body.data.arguments, proposal: { tool: body.data.tool } } as unknown as ApprovalView;
    return { auto: mode === "always_allow" || (mode === "ask_risky" && !riskyApproval(approval)) };
  }, true));
  app.put(APPROVAL_MODE_ROUTE, withAccount(deps, async (account, request, reply) => {
    const body = approvalModeBody.safeParse(request.body);
    if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
    const key = approvalModeKey(account.id);
    if (body.data.initialize) await store.initializeSetting(key, body.data.mode);
    else await store.saveSetting(key, body.data.mode);
    return accountApprovalMode(store, account.id);
  }, true));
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
  const baseCatalog = hideUnconfiguredModels(deps.models.getCatalog());
  const { catalog, oauth } = await enrichCatalogForAccount(baseCatalog, account, deps);
  return { account: publicAccount(account),
    terms: { version: TERMS_VERSION, accepted: accepted?.version === TERMS_VERSION, acceptedAt: accepted?.acceptedAt ?? null },
    model: { current: catalog.current, configured: deps.models.configured(), keys: keyStatus(),
      keySources: await keySources(deps.store, deps.box),
      endpoints: readConfiguredEndpoints(),
      oauth,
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

function detectAccountModel(deps: AuthRouteDeps): Handler {
  return async (account, request, reply) => {
    if (account.role !== "owner") return fail(reply, 403, "ACCESS_DENIED", "Only the owner can inspect server model keys.");
    const body = detectInput.safeParse(request.body);
    if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
    const res = await detectModelsForRequest(body.data, account, deps);
    if (!res.ok) return fail(reply, 400, res.code, res.message);
    return res;
  };
}

function changeModel(deps: AuthRouteDeps): Handler {
  return async (account, request, reply) => {
    if (account.role !== "owner") return fail(reply, 403, "ACCESS_DENIED", "Only the owner can change server model settings.");
    const body = modelInput.extend({ keyOnly: z.literal(true).optional() }).safeParse(request.body);
    if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
    return applyModelChange(reply, account, deps, body.data);
  };
}

async function applyModelChange(
  reply: FastifyReply,
  account: Account,
  deps: AuthRouteDeps,
  data: z.infer<typeof modelInput> & { keyOnly?: true | undefined },
) {
  const keyChanged = hasKeyMutation(data);
  if (data.keyOnly && !keyChanged) return fail(reply, 400, "INVALID_INPUT", "Enter an API key or select a source.");
  const model = await checkModel(data, deps, Boolean(data.keyOnly || keyChanged), account);
  if ("error" in model) return fail(reply, 400, model.error, model.message);
  const applied = await applyKeyChange(deps, model.provider, data);
  if (applied) return fail(reply, 400, applied.code, applied.message);
  const resolvedModel = resolveEffectiveModel(deps, model.provider, model.resolvedModel ?? data.model, keyChanged);
  if (data.keyOnly) return buildKeyOnlyResponse(deps, resolvedModel);
  const selected = (model.provider === "antigravity" || model.provider === "chatgpt")
    ? deps.models.selectModel(model.provider, resolvedModel, data.effort, true, true)
    : deps.models.selectModel(model.provider, resolvedModel, data.effort);
  return modelSelectionResponse(reply, deps, selected, resolvedModel);
}

function hasKeyMutation(data: { apiKey?: string | undefined; keySource?: KeySource | undefined; baseUrl?: string | undefined }): boolean {
  return Boolean(data.apiKey || data.keySource || data.baseUrl?.trim());
}

async function applyKeyChange(deps: AuthRouteDeps, provider: Provider, data: { apiKey?: string | undefined; keySource?: KeySource | undefined; baseUrl?: string | undefined }) {
  await syncClaudeBridgeForSource(provider, data.keySource, Boolean(data.apiKey), deps);
  await saveEndpointIfProvided(provider, data.apiKey, data.baseUrl);
  if (data.apiKey) {
    await storeKey(deps.store, deps.box, provider, data.apiKey);
  } else if (data.keySource) {
    const switched = await selectKeySource(deps.store, deps.box, provider, data.keySource);
    if (!switched.ok) return { code: "MODEL_KEY_REQUIRED", message: switched.message };
  } else if (!data.baseUrl?.trim()) {
    return null;
  }
  deps.models.rebindCurrent?.();
  await syncProviderModels(provider, undefined, { replace: true }).catch(() => undefined);
  await deps.models.refreshCatalog?.(true);
  return null;
}

function resolveEffectiveModel(deps: AuthRouteDeps, provider: Provider, requested: string, keyChanged: boolean): string {
  if (!keyChanged) return requested;
  const ids = (deps.models.getCatalog().providers.find(p => p.id === provider)?.models ?? []).map(m => m.id);
  if (!ids.length || ids.includes(requested)) return requested;
  return provider === "qwen" ? (pickPreferredQwenModel(ids) ?? ids[0]!) : ids[0]!;
}

async function buildKeyOnlyResponse(deps: AuthRouteDeps, resolvedModel: string) {
  const catalog = deps.models.getCatalog();
  return {
    current: catalog.current,
    resolvedModel,
    keys: keyStatus(),
    keySources: await keySources(deps.store, deps.box),
  };
}

async function modelSelectionResponse(
  reply: FastifyReply,
  deps: AuthRouteDeps,
  selected: ReturnType<AuthRouteDeps["models"]["selectModel"]>,
  resolvedModel: string,
) {
  if (!selected.ok) return fail(reply, 400, selected.code ?? "INVALID_MODEL", selected.message ?? "The model could not be selected.");
  return {
    current: selected.current,
    resolvedModel,
    keys: keyStatus(),
    keySources: await keySources(deps.store, deps.box),
  };
}

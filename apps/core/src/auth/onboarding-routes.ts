import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { keySources, keyStatus, selectKeySource, storeKey } from "./model-keys.js";
import {
  detectInput,
  detectModelsForRequest,
  enrichCatalogForAccount,
  readConfiguredEndpoints,
  saveEndpointIfProvided,
  syncClaudeBridgeForSource,
} from "./model-detect.js";
import { hideUnconfiguredModels } from "../models/catalog.js";
import { pickPreferredQwenModel } from "../models/qwen-catalog.js";
import { syncProviderModels } from "../models/sync.js";
import { bearer, checkModel, fail, issues, modelInput, publicAccount, type AuthRouteDeps } from "./http.js";
import type { Account } from "./store.js";

/**
 * Resumable onboarding after the owner account exists (PLAN-AUTH-ONBOARDING P2): step "model" then "profile". Public
 * for the engine (sessions of accounts that are not onboarded are refused there); each route checks the session here.
 */
export const ONBOARDING_ROUTES = [
  "/api/pro/onboarding",
  "/api/pro/onboarding/model",
  "/api/pro/onboarding/model/detect",
  "/api/pro/onboarding/complete",
] as const;

const modelBody = z.union([
  modelInput,
  // Skip: the owner sets the provider and key in .env later; the chat then reports the model as not configured.
  z.object({ skip: z.literal(true) }).strict(),
]);
/**
 * What the owner acknowledges before the first chat. The version is stored with the acceptance, so a changed text can
 * be asked again later. The wording lives in the UI (apps/ui src/lib/auth/labels.ts, termsItems).
 */
export const TERMS_VERSION = "2026-11-23";
const completeBody = z.object({ displayName: z.string().trim().min(1).max(80), acceptedTerms: z.literal(TERMS_VERSION) }).strict();

/** The signed-in owner who still has onboarding to do, or a reply already sent. */
async function onboardingAccount(request: FastifyRequest, reply: FastifyReply, deps: AuthRouteDeps): Promise<Account | undefined> {
  const account = await deps.store.identify(bearer(request) ?? "");
  if (!account) { void fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in to continue the setup."); return undefined; }
  return account;
}

export function registerOnboardingRoutes(app: FastifyInstance, deps: AuthRouteDeps) {
  app.get("/api/pro/onboarding", async (request, reply) => {
    const account = await onboardingAccount(request, reply, deps);
    return account ? onboardingState(account, deps) : reply;
  });
  app.post("/api/pro/onboarding/model/detect", async (request, reply) => detectOnboardingModel(request, reply, deps));
  app.post("/api/pro/onboarding/model", async (request, reply) => saveModel(request, reply, deps));
  app.post("/api/pro/onboarding/complete", async (request, reply) => complete(request, reply, deps));
}

async function detectOnboardingModel(request: FastifyRequest, reply: FastifyReply, deps: AuthRouteDeps) {
  const account = await onboardingAccount(request, reply, deps);
  if (!account) return reply;
  if (account.onboarded) return fail(reply, 409, "ONBOARDING_DONE", "Setup is already complete.");
  const body = detectInput.safeParse(request.body);
  if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
  const res = await detectModelsForRequest(body.data, account, deps);
  if (!res.ok) return fail(reply, 400, res.code, res.message);
  return res;
}

async function onboardingState(account: Account, deps: AuthRouteDeps) {
  if (account.onboarded) return { step: "done", account: publicAccount(account) };
  await deps.models.refreshCatalog?.();
  const baseCatalog = hideUnconfiguredModels(deps.models.getCatalog());
  const { catalog, oauth } = await enrichCatalogForAccount(baseCatalog, account, deps);
  const configured = catalog.providers.some((p) => p.id === catalog.current.provider && p.enabled);
  const current = configured ? catalog.current : { ...catalog.current, model: "" };
  return {
    step: account.onboardingStep ?? "model",
    account: publicAccount(account),
    suggestedName: deps.codeRequired ? account.displayName : deps.suggestedName ?? account.displayName,
    keys: keyStatus(),
    keySources: await keySources(deps.store, deps.box),
    endpoints: readConfiguredEndpoints(),
    oauth,
    current,
    modelConfigured: deps.models.configured(),
    termsVersion: TERMS_VERSION,
    providers: catalog.providers,
    health: { database: deps.database, python: deps.python },
  };
}

async function applyOnboardingKey(deps: AuthRouteDeps, data: z.infer<typeof modelInput>, provider: import("../models/providers.js").Provider) {
  await syncClaudeBridgeForSource(provider, data.keySource, Boolean(data.apiKey), deps);
  await saveEndpointIfProvided(provider, data.apiKey, data.baseUrl);
  if (data.apiKey) {
    await storeKey(deps.store, deps.box, provider, data.apiKey);
  } else if (data.keySource) {
    const switched = await selectKeySource(deps.store, deps.box, provider, data.keySource);
    if (!switched.ok) return switched.message;
  }
  if (data.apiKey || data.keySource || data.baseUrl?.trim()) {
    deps.models.rebindCurrent?.();
    await syncProviderModels(provider, undefined, { replace: true }).catch(() => undefined);
    await deps.models.refreshCatalog?.(true);
  }
  return null;
}

function resolveOnboardingModelId(
  deps: AuthRouteDeps,
  provider: import("../models/providers.js").Provider,
  requested: string,
  keyChanged: boolean,
): string {
  if (provider !== "qwen" || !keyChanged) return requested;
  const ids = (deps.models.getCatalog().providers.find(p => p.id === "qwen")?.models ?? []).map(m => m.id);
  if (!ids.length || ids.includes(requested)) return requested;
  return pickPreferredQwenModel(ids) ?? ids[0]!;
}

function isOAuthProvider(provider: import("../models/providers.js").Provider): boolean {
  return provider === "antigravity" || provider === "chatgpt";
}

function selectOnboardingModel(
  deps: AuthRouteDeps,
  provider: import("../models/providers.js").Provider,
  targetModel: string,
  effort: "low" | "medium" | "high" | undefined,
) {
  if (isOAuthProvider(provider)) return deps.models.selectModel(provider, targetModel, effort, true, true);
  return deps.models.selectModel(provider, targetModel, effort);
}

async function applyOnboardingModel(
  reply: FastifyReply,
  deps: AuthRouteDeps,
  account: Account,
  data: z.infer<typeof modelInput>,
) {
  const keyChanged = Boolean(data.apiKey || data.keySource || data.baseUrl?.trim());
  const model = await checkModel(data, deps, keyChanged, account);
  if ("error" in model) return fail(reply, 400, model.error, model.message);
  const err = await applyOnboardingKey(deps, data, model.provider);
  if (err) return fail(reply, 400, "MODEL_KEY_REQUIRED", err);
  const targetModel = resolveOnboardingModelId(deps, model.provider, model.resolvedModel ?? data.model, keyChanged);
  const selected = selectOnboardingModel(deps, model.provider, targetModel, data.effort);
  if (!selected.ok) return fail(reply, 400, selected.code ?? "INVALID_MODEL", selected.message ?? "The model could not be selected.");
  await deps.store.setOnboardingStep(account.id, "profile");
  return { step: "profile", current: selected.current };
}

/** Step 2: provider, model and (optionally) an API key, checked with the provider before anything is saved. */
async function saveModel(request: FastifyRequest, reply: FastifyReply, deps: AuthRouteDeps) {
  const account = await onboardingAccount(request, reply, deps);
  if (!account) return reply;
  if (account.onboarded) return fail(reply, 409, "ONBOARDING_DONE", "Setup is already complete.");
  const body = modelBody.safeParse(request.body);
  if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
  if ("skip" in body.data) { await deps.store.setOnboardingStep(account.id, "profile"); return { step: "profile", skipped: true }; }
  return applyOnboardingModel(reply, deps, account, body.data);
}

/** Step 3: the name to show; afterwards the account may use the chat. */
async function complete(request: FastifyRequest, reply: FastifyReply, deps: AuthRouteDeps) {
  const account = await onboardingAccount(request, reply, deps);
  if (!account) return reply;
  if (account.onboarded) return { step: "done" };
  if (account.onboardingStep !== "profile") return fail(reply, 409, "STEP_ORDER", "Choose the AI model first.");
  const body = completeBody.safeParse(request.body);
  if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
  await deps.store.saveSetting(`terms.${account.id}`, JSON.stringify({ version: body.data.acceptedTerms, acceptedAt: new Date().toISOString() }));
  await deps.store.completeOnboarding(account.id, body.data.displayName);
  console.log(JSON.stringify({ event: "viper_pro_onboarding_complete", email: account.email }));
  return { step: "done" };
}

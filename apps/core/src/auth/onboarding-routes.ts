import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { keyStatus, storeKey } from "./model-keys.js";
import { bearer, checkModel, fail, issues, publicAccount, type AuthRouteDeps } from "./http.js";
import type { Account } from "./store.js";

/**
 * Resumable onboarding after the owner account exists (PLAN-AUTH-ONBOARDING P2): step "model" then "profile". Public
 * for the engine (sessions of accounts that are not onboarded are refused there); each route checks the session here.
 */
export const ONBOARDING_ROUTES = ["/api/pro/onboarding", "/api/pro/onboarding/model", "/api/pro/onboarding/complete"] as const;

const modelBody = z.union([
  z.object({ provider: z.string(), model: z.string().min(1).max(100), effort: z.string().optional(), apiKey: z.string().trim().min(8).max(500).optional() }).strict(),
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
  app.post("/api/pro/onboarding/model", async (request, reply) => saveModel(request, reply, deps));
  app.post("/api/pro/onboarding/complete", async (request, reply) => complete(request, reply, deps));
}

function onboardingState(account: Account, deps: AuthRouteDeps) {
  if (account.onboarded) return { step: "done", account: publicAccount(account) };
  const catalog = deps.models.getCatalog();
  return { step: account.onboardingStep ?? "model", account: publicAccount(account),
    suggestedName: deps.codeRequired ? account.displayName : deps.suggestedName ?? account.displayName,
    keys: keyStatus(), current: catalog.current, modelConfigured: deps.models.configured(), termsVersion: TERMS_VERSION,
    providers: catalog.providers.map(p => ({ id: p.id, name: p.name, models: p.models.map(m => ({ id: m.id, name: m.name, badge: m.badge })) })),
    health: { database: deps.database, python: deps.python } };
}

/** Step 2: provider, model and (optionally) an API key, checked with the provider before anything is saved. */
async function saveModel(request: FastifyRequest, reply: FastifyReply, deps: AuthRouteDeps) {
  const account = await onboardingAccount(request, reply, deps);
  if (!account) return reply;
  if (account.onboarded) return fail(reply, 409, "ONBOARDING_DONE", "Setup is already complete.");
  const body = modelBody.safeParse(request.body);
  if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
  if ("skip" in body.data) { await deps.store.setOnboardingStep(account.id, "profile"); return { step: "profile", skipped: true }; }
  const model = await checkModel(body.data, deps);
  if ("error" in model) return fail(reply, 400, model.error, model.message);
  if (body.data.apiKey) await storeKey(deps.store, deps.box, model.provider, body.data.apiKey);
  const selected = deps.models.selectModel(model.provider, body.data.model, body.data.effort);
  if (!selected.ok) return fail(reply, 400, selected.code ?? "INVALID_MODEL", selected.message ?? "The model could not be selected.");
  await deps.store.setOnboardingStep(account.id, "profile");
  return { step: "profile" };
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

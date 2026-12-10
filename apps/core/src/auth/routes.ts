import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { verifyPassword } from "./crypto.js";
import { bearer, fail, issues, publicAccount, viaNetwork, type AuthRouteDeps } from "./http.js";
import { ONBOARDING_ROUTES, registerOnboardingRoutes } from "./onboarding-routes.js";
import { registerAccountRoutes } from "./account-routes.js";
import { clientAddress, deviceLabel } from "./client.js";
import { registerGoogleRoutes } from "../integrations/google/routes.js";
import { EMAIL, OwnerExistsError, type Account } from "./store.js";

export type { AuthRouteDeps } from "./http.js";

/**
 * Served without a bearer token (engine `publicRoutes`). Onboarding and logout check the session themselves: an
 * account that has not finished onboarding is refused by every other route, including the chat API.
 */
const OAUTH_ONBOARDING_ROUTES = [
  "/api/pro/integrations/claude",
  "/api/pro/integrations/claude/connect-pro",
  "/api/pro/integrations/claude/switch-auth",
  "/api/pro/integrations/claude/disconnect",
  "/api/pro/integrations/claude/activate-model",
  "/api/pro/integrations/antigravity",
  "/api/pro/integrations/antigravity/connect",
  "/api/pro/integrations/antigravity/connect-local",
  "/api/pro/integrations/antigravity/disconnect",
  "/api/pro/integrations/chatgpt",
  "/api/pro/integrations/chatgpt/connect",
  "/api/pro/integrations/chatgpt/select",
  "/api/pro/integrations/chatgpt/cancel",
  "/api/pro/integrations/chatgpt/disconnect",
  "/api/pro/integrations/chatgpt/welcome",
] as const;

export const PUBLIC_AUTH_ROUTES = [
  "/api/pro/setup/status",
  "/api/pro/setup",
  "/api/pro/auth/login",
  "/api/pro/auth/logout",
  ...ONBOARDING_ROUTES,
  ...OAUTH_ONBOARDING_ROUTES,
] as const;

const email = z.string().trim().toLowerCase().max(254).regex(EMAIL, "a valid email address");
const setupBody = z.object({ code: z.string().max(20).optional(), email, password: z.string().min(8, "at least 8 characters").max(200) }).strict();
const loginBody = z.object({ email: z.string().trim().toLowerCase().max(254), password: z.string().max(200) }).strict();

export function registerAuthRoutes(app: FastifyInstance, deps: AuthRouteDeps) {
  app.get("/api/pro/setup/status", async (request) => setupStatus(deps, viaNetwork(request)));
  app.post("/api/pro/setup", async (request, reply) => createOwner(request, reply, deps));
  app.post("/api/pro/auth/login", async (request, reply) => login(request, reply, deps));
  app.post("/api/pro/auth/logout", async (request, reply) => {
    const token = bearer(request); if (token) await deps.store.revoke(token);
    return reply.code(204).send();
  });
  // Not public: the engine's authentication already refused tokens of accounts that are not onboarded.
  app.get("/api/pro/auth/me", async (request) => {
    const account = await deps.store.identify(bearer(request) ?? "");
    return account ? { account: publicAccount(account) } : { account: { email: null, displayName: "Pengguna lokal", role: "owner", onboarded: true }, interim: true };
  });
  registerOnboardingRoutes(app, deps);
  registerAccountRoutes(app, deps);
  registerGoogleRoutes(app, deps);
}

/** needsSetup stays true until the owner finished onboarding. phase: "account" = create the owner, "continue" = sign in. */
async function setupStatus(deps: AuthRouteDeps, remote: boolean) {
  const owner = await deps.store.owner();
  if (owner?.onboarded) return { needsSetup: false };
  if (owner) return { needsSetup: true, phase: "continue" };
  await deps.setupCode();
  return { needsSetup: true, phase: "account", codeRequired: deps.codeRequired || remote };
}

/** Onboarding step 1: the owner account (email + password). Steps 2-3 continue with the returned session. */
async function createOwner(request: FastifyRequest, reply: FastifyReply, deps: AuthRouteDeps) {
  if (await deps.store.owner()) return fail(reply, 409, "SETUP_DONE", "The owner account exists. Sign in to continue.");
  const body = setupBody.safeParse(request.body);
  if (!body.success) return fail(reply, 400, "INVALID_INPUT", issues(body.error));
  // A direct request from another machine, or a UI exposed to the network, must show the terminal code.
  if ((deps.codeRequired || viaNetwork(request)) && !deps.codes.valid(body.data.code)) {
    return fail(reply, 403, "INVALID_CODE", "The setup code is wrong or expired. Use the code shown in the terminal.");
  }
  let owner: Account;
  try {
    owner = await deps.store.createOwner({ email: body.data.email, password: body.data.password,
      displayName: deps.suggestedName ?? "", actorId: await deps.store.ownerActorId() });
  } catch (error) { if (error instanceof OwnerExistsError) return fail(reply, 409, "SETUP_DONE", error.message); throw error; }
  await deps.codes.consume();
  const session = await deps.store.issue(owner.id, "session", deviceLabel(request));
  console.log(JSON.stringify({ event: "viper_pro_owner_created", email: owner.email }));
  return { token: session.token, expiresAt: session.expiresAt, account: publicAccount(owner) };
}

async function login(request: FastifyRequest, reply: FastifyReply, deps: AuthRouteDeps) {
  if (!(await deps.store.owner())) return fail(reply, 409, "SETUP_REQUIRED", "Viper Pro is not set up yet.");
  const body = loginBody.safeParse(request.body);
  if (!body.success) return fail(reply, 400, "INVALID_INPUT", "Email and password are required.");
  const keys = [`user:${body.data.email}`, `ip:${clientAddress(request)}`];
  const wait = deps.limiter.retryAfter(keys);
  if (wait > 0) return fail(reply, 429, "TOO_MANY_ATTEMPTS", "Too many failed sign-ins. Try again later.", { retryAfterSeconds: Math.ceil(wait / 1000) });
  const account = await deps.store.byEmail(body.data.email);
  if (!account || !(await verifyPassword(body.data.password, account.passwordHash))) {
    deps.limiter.fail(keys);
    return fail(reply, 401, "INVALID_LOGIN", "Wrong email or password.");
  }
  deps.limiter.reset(keys);
  const session = await deps.store.issue(account.id, "session", deviceLabel(request));
  return { token: session.token, expiresAt: session.expiresAt, account: publicAccount(account) };
}

import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { DynamicModelManager } from "../models/dynamic.js";
import { verifyPassword, type SecretBox } from "./crypto.js";
import { isProvider, keyStatus, storeKey, verifyKey, KEY_ENV, type Provider } from "./model-keys.js";
import type { LoginLimiter } from "./rate-limit.js";
import type { SetupCodes } from "./setup-code.js";
import { OwnerExistsError, USERNAME, type Account, type AuthStore } from "./store.js";

/** Served without a bearer token (engine `publicRoutes`); everything else under /api/pro/auth needs one. */
export const PUBLIC_AUTH_ROUTES = ["/api/pro/setup/status", "/api/pro/setup", "/api/pro/auth/login"] as const;

export interface AuthRouteDeps {
  readonly store: AuthStore; readonly box: SecretBox; readonly codes: SetupCodes; readonly limiter: LoginLimiter;
  readonly models: Pick<DynamicModelManager, "getCatalog" | "selectModel">;
  readonly setupCode: () => Promise<void>; readonly python: boolean; readonly database: string;
  /** UI or core reachable from the network: the terminal setup code must prove local access. */
  readonly codeRequired: boolean;
  /** Prefill for the owner name (the OS account), only offered when setup is local-only. */
  readonly suggestedName?: string | undefined;
}

const password = z.string().min(8, "at least 8 characters").max(200);
const setupBody = z.object({
  code: z.string().max(20).optional(), username: z.string().trim().toLowerCase().regex(USERNAME, "3-32 letters, digits, . _ -"),
  displayName: z.string().trim().min(1).max(80), password,
  model: z.object({ provider: z.string(), model: z.string().min(1).max(100), effort: z.string().optional(),
    apiKey: z.string().trim().min(8).max(500).optional() }).strict(),
}).strict();
const loginBody = z.object({ username: z.string().trim().toLowerCase().max(32), password: z.string().max(200) }).strict();

const fail = (reply: FastifyReply, status: number, code: string, message: string, extra: object = {}) =>
  reply.code(status).send({ error: { code, message, ...extra } });
const publicAccount = (account: Account) => ({ username: account.username, displayName: account.displayName, role: account.role });
const bearer = (request: FastifyRequest) => /^Bearer (\S+)$/i.exec(request.headers.authorization ?? "")?.[1];
const loopback = (request: FastifyRequest) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress ?? "");

export function registerAuthRoutes(app: FastifyInstance, deps: AuthRouteDeps) {
  app.get("/api/pro/setup/status", async () => setupStatus(deps));
  app.post("/api/pro/setup", async (request, reply) => setup(request, reply, deps));
  app.post("/api/pro/auth/login", async (request, reply) => login(request, reply, deps));
  app.post("/api/pro/auth/logout", async (request, reply) => {
    const token = bearer(request); if (token) await deps.store.revoke(token);
    return reply.code(204).send();
  });
  app.get("/api/pro/auth/me", async (request, reply) => {
    const account = await deps.store.identify(bearer(request) ?? "");
    // Before onboarding the interim local token still works; it maps to the local owner (PLAN-AUTH-ONBOARDING).
    return account ? { account: publicAccount(account) } : reply.send({ account: { username: "local", displayName: "Pengguna lokal", role: "owner" }, interim: true });
  });
}

async function setupStatus(deps: AuthRouteDeps) {
  if (await deps.store.owner()) return { needsSetup: false };
  await deps.setupCode();
  const catalog = deps.models.getCatalog();
  return { needsSetup: true, codeRequired: deps.codeRequired, ...(deps.codeRequired || !deps.suggestedName ? {} : { suggestedName: deps.suggestedName }),
    keys: keyStatus(), current: catalog.current,
    providers: catalog.providers.map(p => ({ id: p.id, name: p.name, models: p.models.map(m => ({ id: m.id, name: m.name, badge: m.badge })) })),
    efforts: catalog.efforts.map(e => ({ id: e.id, name: e.name })),
    health: { database: deps.database, python: deps.python } };
}

/** Validates everything (code, account, model key) before creating anything, so a failure leaves no half setup. */
async function setup(request: FastifyRequest, reply: FastifyReply, deps: AuthRouteDeps) {
  if (await deps.store.owner()) return fail(reply, 409, "SETUP_DONE", "Viper Pro is already set up. Sign in instead.");
  const body = setupBody.safeParse(request.body);
  if (!body.success) return fail(reply, 400, "INVALID_INPUT", body.error.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("; "));
  // A direct request from another machine, or a UI exposed to the network, must show the terminal code.
  const needsCode = deps.codeRequired || !loopback(request);
  if (needsCode && !deps.codes.valid(body.data.code)) return fail(reply, 403, "INVALID_CODE", "The setup code is wrong or expired. Use the code shown in the terminal.");
  const model = await checkModel(body.data.model, deps);
  if ("error" in model) return fail(reply, 400, model.error, model.message);
  let owner: Account;
  try { owner = await deps.store.createOwner({ ...body.data, actorId: await deps.store.ownerActorId() }); }
  catch (error) { if (error instanceof OwnerExistsError) return fail(reply, 409, "SETUP_DONE", error.message); throw error; }
  if (body.data.model.apiKey) await storeKey(deps.store, deps.box, model.provider, body.data.model.apiKey);
  deps.models.selectModel(model.provider, body.data.model.model, body.data.model.effort);
  await deps.codes.consume();
  const session = await deps.store.issue(owner.id, "session");
  console.log(JSON.stringify({ event: "viper_pro_owner_created", username: owner.username }));
  return { token: session.token, expiresAt: session.expiresAt, account: publicAccount(owner) };
}

async function checkModel(input: z.infer<typeof setupBody>["model"], deps: AuthRouteDeps): Promise<{ provider: Provider } | { error: string; message: string }> {
  if (!isProvider(input.provider)) return { error: "INVALID_MODEL", message: `Unknown provider ${input.provider}` };
  const known = deps.models.getCatalog().providers.find(p => p.id === input.provider)?.models.some(m => m.id === input.model);
  if (input.provider !== "openai" && !known) return { error: "INVALID_MODEL", message: `Unknown model ${input.model}` };
  if (!input.apiKey) {
    return keyStatus()[input.provider] === "missing" ? { error: "MODEL_KEY_REQUIRED", message: `Enter the ${KEY_ENV[input.provider]}.` } : { provider: input.provider };
  }
  const check = await verifyKey(input.provider, input.apiKey);
  return check.ok ? { provider: input.provider } : { error: "MODEL_KEY_REJECTED", message: `The API key was not accepted: ${check.reason}.` };
}

async function login(request: FastifyRequest, reply: FastifyReply, deps: AuthRouteDeps) {
  if (!(await deps.store.owner())) return fail(reply, 409, "SETUP_REQUIRED", "Viper Pro is not set up yet.");
  const body = loginBody.safeParse(request.body);
  if (!body.success) return fail(reply, 400, "INVALID_INPUT", "Username and password are required.");
  const keys = [`user:${body.data.username}`, `ip:${request.socket.remoteAddress ?? "?"}`];
  const wait = deps.limiter.retryAfter(keys);
  if (wait > 0) return fail(reply, 429, "TOO_MANY_ATTEMPTS", "Too many failed sign-ins. Try again later.", { retryAfterSeconds: Math.ceil(wait / 1000) });
  const account = await deps.store.byUsername(body.data.username);
  if (!account || !(await verifyPassword(body.data.password, account.passwordHash))) {
    deps.limiter.fail(keys);
    return fail(reply, 401, "INVALID_LOGIN", "Wrong username or password.");
  }
  deps.limiter.reset(keys);
  const session = await deps.store.issue(account.id, "session");
  return { token: session.token, expiresAt: session.expiresAt, account: publicAccount(account) };
}

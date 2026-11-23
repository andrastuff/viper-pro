import type { FastifyReply, FastifyRequest } from "fastify";
import type { DynamicModelManager } from "../models/dynamic.js";
import type { SecretBox } from "./crypto.js";
import { isProvider, keyStatus, verifyKey, KEY_ENV, type Provider } from "./model-keys.js";
import type { LoginLimiter } from "./rate-limit.js";
import type { SetupCodes } from "./setup-code.js";
import type { Account, AuthStore } from "./store.js";

export interface AuthRouteDeps {
  readonly store: AuthStore; readonly box: SecretBox; readonly codes: SetupCodes; readonly limiter: LoginLimiter;
  readonly models: Pick<DynamicModelManager, "getCatalog" | "selectModel" | "configured">;
  readonly setupCode: () => Promise<void>; readonly python: boolean; readonly database: string;
  /** UI or core reachable from the network: the terminal setup code must prove local access. */
  readonly codeRequired: boolean;
  /** Prefill for the owner name (the OS account), only offered when setup is local-only. */
  readonly suggestedName?: string | undefined;
}

export const fail = (reply: FastifyReply, status: number, code: string, message: string, extra: object = {}) =>
  reply.code(status).send({ error: { code, message, ...extra } });
export const publicAccount = (account: Account) => ({ email: account.email, displayName: account.displayName, role: account.role, onboarded: account.onboarded });
export const bearer = (request: FastifyRequest) => /^Bearer (\S+)$/i.exec(request.headers.authorization ?? "")?.[1];
export const loopback = (request: FastifyRequest) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(request.socket.remoteAddress ?? "");
/** From another machine, or relayed by the UI's server for a visitor that came over the network (X-Viper-Remote). */
export const viaNetwork = (request: FastifyRequest) => !loopback(request) || request.headers["x-viper-remote"] === "1";
export const issues = (error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] }) =>
  error.issues.map(issue => `${issue.path.join(".")}: ${issue.message}`).join("; ");

export interface ModelInput { readonly provider: string; readonly model: string; readonly apiKey?: string | undefined }

/** Known provider and model; a key from the request is checked live, else one must already be configured. */
export async function checkModel(input: ModelInput, deps: Pick<AuthRouteDeps, "models">): Promise<{ provider: Provider } | { error: string; message: string }> {
  if (!isProvider(input.provider)) return { error: "INVALID_MODEL", message: `Unknown provider ${input.provider}` };
  const known = deps.models.getCatalog().providers.find(p => p.id === input.provider)?.models.some(m => m.id === input.model);
  if (input.provider !== "openai" && !known) return { error: "INVALID_MODEL", message: `Unknown model ${input.model}` };
  if (!input.apiKey) {
    return keyStatus()[input.provider] === "missing" ? { error: "MODEL_KEY_REQUIRED", message: `Enter the ${KEY_ENV[input.provider]}.` } : { provider: input.provider };
  }
  const check = await verifyKey(input.provider, input.apiKey);
  return check.ok ? { provider: input.provider } : { error: "MODEL_KEY_REJECTED", message: `The API key was not accepted: ${check.reason}.` };
}

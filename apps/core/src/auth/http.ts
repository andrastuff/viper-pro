import type { FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import type { DynamicModelManager } from "../models/dynamic.js";
import type { AntigravityClient } from "../models/antigravity/client.js";
import type { AntigravityTokenStore } from "../models/antigravity/token-store.js";
import type { ChatGptService } from "../models/chatgpt/service.js";
import type { SecretBox } from "./crypto.js";
import { envForKeyVerification, keyStatus, verifyKey, KEY_ENV, type KeySource } from "./model-keys.js";
import { verifySpecialProviderOnboarding } from "./model-detect.js";
import { isAllowedEndpointUrl } from "../models/endpoints.js";
import { isProvider, PROVIDERS, validModelId, type Provider } from "../models/providers.js";
import { matchesOllamaModel } from "../models/ollama.js";
import type { LoginLimiter } from "./rate-limit.js";
import type { SetupCodes } from "./setup-code.js";
import type { Account, AuthStore } from "./store.js";

export interface AuthRouteDeps {
  readonly google?: import("../integrations/google/credentials.js").GoogleCredentials;
  readonly onGoogleChanged?: (actorId?: string) => Promise<unknown>;
  readonly store: AuthStore; readonly box: SecretBox; readonly codes: SetupCodes; readonly limiter: LoginLimiter;
  readonly models: Pick<DynamicModelManager, "getCatalog" | "selectModel" | "configured">
    & Partial<Pick<DynamicModelManager, "refreshCatalog" | "rebindCurrent">>;
  readonly antigravity?: { readonly tokens: Pick<AntigravityTokenStore, "load">; readonly client: Pick<AntigravityClient, "models">; readonly appId: string };
  readonly chatgpt?: { readonly service: ChatGptService; readonly appId: string };
  readonly workspaceRoot?: string;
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

export interface ModelInput {
  readonly provider: string;
  readonly model: string;
  readonly apiKey?: string | undefined;
  readonly keySource?: KeySource | undefined;
  readonly baseUrl?: string | undefined;
}
export const modelInput = z.object({
  provider: z.string().max(40),
  model: z.string().trim().min(1).max(128),
  effort: z.enum(["low", "medium", "high"]).optional(),
  apiKey: z.string().trim().min(8).max(500).optional(),
  keySource: z.enum(["environment", "saved"]).optional(),
  baseUrl: z.string().trim().max(300).optional(),
}).strict();

/** Known provider and model; a key from the request is checked live, else one must already be configured. */
export async function checkModel(
  input: ModelInput,
  deps: AuthRouteDeps | Pick<AuthRouteDeps, "models">,
  manual = false,
  account?: Account,
): Promise<{ provider: Provider; resolvedModel?: string } | { error: string; message: string }> {
  const { provider, model } = input;
  if (!validIdentity(provider, model)) return { error: "INVALID_MODEL", message: "Invalid model or provider." };
  if (input.baseUrl?.trim() && !isAllowedEndpointUrl(input.baseUrl.trim())) {
    return { error: "INVALID_ENDPOINT", message: "Endpoint must be HTTPS or loopback HTTP." };
  }
  if (isSpecialProvider(provider)) return checkSpecialProvider(provider, input, deps, account);
  if (!manual && !acceptsModel(deps.models, provider, model)) {
    return { error: "INVALID_MODEL", message: `Unknown model ${model}` };
  }
  return checkProviderKey(provider, model, input);
}

async function checkProviderKey(provider: Exclude<Provider, "ollama" | "antigravity" | "chatgpt">, model: string, input: ModelInput) {
  if (!input.apiKey) {
    if (input.keySource || keyStatus()[provider] !== "missing") return { provider };
    return { error: "MODEL_KEY_REQUIRED", message: `Enter the ${KEY_ENV[provider]}.` };
  }
  const probeEnv = envForKeyVerification(provider, input.apiKey, process.env, input.baseUrl);
  const check = await verifyKey(provider, input.apiKey, probeEnv, fetch, model);
  if (check.ok) return { provider, ...(check.resolvedModel ? { resolvedModel: check.resolvedModel } : {}) };
  return { error: "MODEL_KEY_REJECTED", message: `The provider could not verify the key and selected model: ${check.reason}.` };
}

function validIdentity(provider: string, model: string): provider is Provider { return isProvider(provider) && validModelId(model); }

function isSpecialProvider(provider: Provider): provider is "ollama" | "antigravity" | "chatgpt" {
  return provider === "ollama" || provider === "antigravity" || provider === "chatgpt";
}

async function checkSpecialProvider(
  provider: "ollama" | "antigravity" | "chatgpt",
  input: ModelInput,
  deps: Partial<AuthRouteDeps> & Pick<AuthRouteDeps, "models">,
  account?: Account,
) {
  if (provider === "ollama") return checkOllama(input, deps.models);
  if (account && (deps.antigravity || deps.chatgpt)) {
    return verifySpecialProviderOnboarding(provider, account, deps as AuthRouteDeps);
  }
  if (provider === "chatgpt") return { error: "CHATGPT_SETUP_REQUIRED", message: "Connect ChatGPT in settings after onboarding." };
  return { error: "ANTIGRAVITY_SETUP_REQUIRED", message: "Connect Antigravity in settings after onboarding." };
}

function acceptsModel(models: AuthRouteDeps["models"], provider: Provider, model: string) {
  return PROVIDERS[provider].customModel || catalogModels(models, provider).some(m => m.id === model);
}

function catalogModels(models: AuthRouteDeps["models"], provider: Provider) {
  return models.getCatalog().providers.find(p => p.id === provider)?.models ?? [];
}

async function checkOllama(input: ModelInput, models: AuthRouteDeps["models"]) {
  if (input.apiKey) return { error: "INVALID_INPUT", message: "Local Ollama does not need an API key." };
  await models.refreshCatalog?.(true);
  if (!catalogModels(models, "ollama").some(m => matchesOllamaModel(m.id, input.model))) {
    return { error: "INVALID_MODEL", message: "Start Ollama and install the selected model, then retry." };
  }
  return { provider: "ollama" as const };
}

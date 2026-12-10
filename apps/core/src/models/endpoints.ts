import type { CustomModelItem } from "./config-store.js";

export type EndpointKey = "anthropic" | "gemini" | "openai" | "qwen" | "qwenTokenPlan" | "ollama";
export type ProviderEndpointMap = Readonly<Record<EndpointKey, string>>;

export const DEFAULT_ENDPOINTS: ProviderEndpointMap = {
  anthropic: "https://api.anthropic.com",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai/",
  openai: "https://api.openai.com/v1",
  qwen: "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
  qwenTokenPlan: "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
  ollama: "http://127.0.0.1:11434/v1",
};

export const ENDPOINT_ENV: ProviderEndpointMap = {
  anthropic: "ANTHROPIC_BASE_URL",
  gemini: "GEMINI_BASE_URL",
  openai: "OPENAI_BASE_URL",
  qwen: "DASHSCOPE_BASE_URL",
  qwenTokenPlan: "DASHSCOPE_TOKEN_PLAN_BASE_URL",
  ollama: "OLLAMA_BASE_URL",
};

export type EndpointsConfig = { readonly [K in EndpointKey]?: string | undefined };
export type EndpointEnv = Readonly<Record<string, string | undefined>>;

export function isDashScopeTokenPlanKey(key: string | undefined): boolean {
  return Boolean(key?.trim().startsWith("sk-sp-"));
}

export function isAllowedEndpointUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    if (url.username || url.password || url.hash || url.search) return false;
    if (url.protocol === "https:") return true;
    const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    return url.protocol === "http:" && local;
  } catch {
    return false;
  }
}

export function validateEndpointUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const url = new URL(trimmed);
  if (!isAllowedEndpointUrl(trimmed)) {
    throw new Error("Model endpoint must be HTTPS or loopback HTTP, without credentials, query or fragment");
  }
  return trimmed.endsWith("/") && trimmed.includes("/v1beta/openai/") ? trimmed : url.href.replace(/\/$/, "");
}

function isStandardDashScopeUrl(rawUrl: string): boolean {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === "dashscope-intl.aliyuncs.com" || host === "dashscope.aliyuncs.com" || host === "dashscope-us.aliyuncs.com";
  } catch {
    return false;
  }
}

export function resolveEndpointEntry(
  key: EndpointKey,
  env: EndpointEnv = process.env,
  configured?: EndpointsConfig,
): string {
  const fromEnv = env[ENDPOINT_ENV[key]]?.trim();
  const fromConfig = configured?.[key]?.trim();
  const raw = fromEnv || fromConfig || DEFAULT_ENDPOINTS[key];
  return validateEndpointUrl(raw);
}

function nonStandardDashScopeEnv(env: EndpointEnv): string {
  const baseEnv = env.DASHSCOPE_BASE_URL?.trim();
  return baseEnv && !isStandardDashScopeUrl(baseEnv) ? baseEnv : "";
}

export function resolveQwenEndpointForKey(
  apiKey: string | undefined,
  env: EndpointEnv = process.env,
  configured?: EndpointsConfig,
): string {
  if (!isDashScopeTokenPlanKey(apiKey)) return resolveEndpointEntry("qwen", env, configured);
  const raw = env.DASHSCOPE_TOKEN_PLAN_BASE_URL?.trim()
    || nonStandardDashScopeEnv(env)
    || configured?.qwenTokenPlan?.trim()
    || DEFAULT_ENDPOINTS.qwenTokenPlan;
  return validateEndpointUrl(raw);
}

export function fillDefaultEndpoints(existing?: EndpointsConfig): Record<EndpointKey, string> {
  const out = {} as Record<EndpointKey, string>;
  for (const key of Object.keys(DEFAULT_ENDPOINTS) as EndpointKey[]) {
    out[key] = existing?.[key]?.trim() || DEFAULT_ENDPOINTS[key];
  }
  return out;
}

export function resolveAllEndpoints(env: EndpointEnv = process.env, configured?: EndpointsConfig): Record<EndpointKey, string> {
  return {
    anthropic: resolveEndpointEntry("anthropic", env, configured),
    gemini: resolveEndpointEntry("gemini", env, configured),
    openai: resolveEndpointEntry("openai", env, configured),
    qwen: resolveEndpointEntry("qwen", env, configured),
    qwenTokenPlan: resolveEndpointEntry("qwenTokenPlan", env, configured),
    ollama: resolveEndpointEntry("ollama", env, configured),
  };
}

export function enrichModelsWithMetadata<T extends { readonly id: string; readonly name: string; readonly description: string }>(
  items: readonly T[],
  known: readonly CustomModelItem[],
): T[] {
  const map = new Map(known.map((item) => [item.id, item]));
  return items.map((item) => {
    const ref = map.get(item.id);
    if (!ref) return item;
    return {
      ...item,
      name: ref.name,
      description: ref.description,
      ...(ref.contextWindow === undefined ? {} : { contextWindow: ref.contextWindow }),
    };
  });
}

import type { KeySourceInfo, KeyState, OAuthSummary } from "@/lib/auth/account-api";
import type { ProviderChoice } from "@/lib/auth/pro-auth";

export type ProviderFamilyId = "anthropic" | "google" | "openai" | "qwen" | "ollama";
export type AuthOptionMode = "environment" | "saved" | "oauth" | "local";
export type OAuthModalKind = "claude" | "antigravity" | "chatgpt";

export interface ProviderFamilyDef {
  readonly id: ProviderFamilyId;
  readonly name: string;
  readonly keyProvider: "anthropic" | "gemini" | "openai" | "qwen" | null;
  readonly oauthProvider: "anthropic" | "antigravity" | "chatgpt" | null;
  readonly oauthLabel: string | null;
  readonly oauthModal: OAuthModalKind | null;
}

export const PROVIDER_FAMILIES: readonly ProviderFamilyDef[] = [
  { id: "anthropic", name: "Anthropic Claude", keyProvider: "anthropic", oauthProvider: "anthropic", oauthLabel: "OAuth · Claude Pro", oauthModal: "claude" },
  { id: "google", name: "Google Gemini", keyProvider: "gemini", oauthProvider: "antigravity", oauthLabel: "OAuth · Antigravity", oauthModal: "antigravity" },
  { id: "openai", name: "OpenAI", keyProvider: "openai", oauthProvider: "chatgpt", oauthLabel: "OAuth · ChatGPT", oauthModal: "chatgpt" },
  { id: "qwen", name: "Qwen · DashScope", keyProvider: "qwen", oauthProvider: null, oauthLabel: null, oauthModal: null },
  { id: "ollama", name: "Ollama · Local", keyProvider: null, oauthProvider: null, oauthLabel: null, oauthModal: null },
];

const FAMILY_OF: Record<string, ProviderFamilyId> = {
  anthropic: "anthropic",
  gemini: "google",
  antigravity: "google",
  openai: "openai",
  chatgpt: "openai",
  qwen: "qwen",
  ollama: "ollama",
};

const ENDPOINT_DEFAULTS: Record<Exclude<ProviderFamilyId, "qwen">, { readonly key: string; readonly fallback: string }> = {
  anthropic: { key: "anthropic", fallback: "https://api.anthropic.com" },
  google: { key: "gemini", fallback: "https://generativelanguage.googleapis.com/v1beta/openai/" },
  openai: { key: "openai", fallback: "https://api.openai.com/v1" },
  ollama: { key: "ollama", fallback: "http://127.0.0.1:11434/v1" },
};

export function familyById(id: ProviderFamilyId): ProviderFamilyDef {
  return PROVIDER_FAMILIES.find((f) => f.id === id) ?? PROVIDER_FAMILIES[0]!;
}

export function familyOfProvider(providerId: string): ProviderFamilyId {
  return FAMILY_OF[providerId] ?? "anthropic";
}

export function backendProviderFor(familyId: ProviderFamilyId, authMode: AuthOptionMode): string {
  const family = familyById(familyId);
  if (familyId === "ollama" || authMode === "local") return "ollama";
  if (authMode === "oauth" && family.oauthProvider) return family.oauthProvider;
  return family.keyProvider ?? "ollama";
}

function hasModelsFor(providers: readonly ProviderChoice[] | undefined, id: string): boolean {
  return (providers?.find((p) => p.id === id)?.models.length ?? 0) > 0;
}

export function isOAuthConnected(familyId: ProviderFamilyId, oauth?: OAuthSummary, providers?: readonly ProviderChoice[]): boolean {
  const byOAuth: Record<ProviderFamilyId, boolean> = {
    anthropic: Boolean(oauth?.anthropic?.connected),
    google: Boolean(oauth?.gemini?.connected) || hasModelsFor(providers, "antigravity"),
    openai: Boolean(oauth?.openai?.connected) || hasModelsFor(providers, "chatgpt"),
    qwen: false,
    ollama: false,
  };
  return byOAuth[familyId];
}

export function isOAuthActiveForFamily(familyId: ProviderFamilyId, currentProvider: string, oauth?: OAuthSummary): boolean {
  if (familyId === "anthropic") return currentProvider === "anthropic" && Boolean(oauth?.anthropic?.active);
  if (familyId === "google") return currentProvider === "antigravity";
  if (familyId === "openai") return currentProvider === "chatgpt";
  return false;
}

export function initialAuthModeFor(
  familyId: ProviderFamilyId,
  currentProvider: string,
  keys: Readonly<Record<string, KeyState>>,
  keySources?: Readonly<Record<string, KeySourceInfo>>,
  oauth?: OAuthSummary,
): AuthOptionMode {
  if (familyId === "ollama") return "local";
  if (isOAuthActiveForFamily(familyId, currentProvider, oauth)) return "oauth";
  const keyProv = familyById(familyId).keyProvider;
  if (!keyProv) return "local";
  const active = keySources?.[keyProv]?.active ?? keys[keyProv];
  return active === "environment" ? "environment" : "saved";
}

export function defaultEndpointFor(
  familyId: ProviderFamilyId,
  apiKey: string,
  endpoints?: Readonly<Record<string, string>>,
): string {
  if (familyId === "qwen") {
    const tokenPlan = apiKey.trim().startsWith("sk-sp-");
    return tokenPlan
      ? (endpoints?.qwenTokenPlan ?? "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1")
      : (endpoints?.qwen ?? "https://dashscope-intl.aliyuncs.com/compatible-mode/v1");
  }
  const spec = ENDPOINT_DEFAULTS[familyId];
  return endpoints?.[spec.key] ?? spec.fallback;
}

function keyBadge(keyState: KeyState, labels: { readonly environment: string; readonly saved: string }) {
  if (keyState === "environment") return { text: labels.environment, tone: "good" as const };
  if (keyState === "saved") return { text: labels.saved, tone: "good" as const };
  return null;
}

export function familyBadgeInfo(
  family: ProviderFamilyDef,
  currentProvider: string,
  keys: Readonly<Record<string, KeyState>>,
  oauth: OAuthSummary | undefined,
  providers: readonly ProviderChoice[],
  labels: { readonly environment: string; readonly saved: string; readonly missing: string },
): { readonly text: string; readonly tone: "good" | "muted" } {
  if (family.id === "ollama") {
    return hasModelsFor(providers, "ollama") ? { text: "Lokal aktif", tone: "good" } : { text: "Lokal", tone: "muted" };
  }
  if (isOAuthActiveForFamily(family.id, currentProvider, oauth)) {
    return { text: family.oauthLabel ?? "OAuth", tone: "good" };
  }
  const keyState = family.keyProvider ? (keys[family.keyProvider] ?? "missing") : "missing";
  const keyPill = keyBadge(keyState, labels);
  if (keyPill) return keyPill;
  if (isOAuthConnected(family.id, oauth, providers)) return { text: family.oauthLabel ?? "OAuth", tone: "good" };
  return { text: labels.missing, tone: "muted" };
}

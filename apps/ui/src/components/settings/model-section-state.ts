import type { AccountView, KeySourceInfo, KeyState } from "@/lib/auth/account-api";
import { accountApi } from "@/lib/auth/account-api";
import type { AccountLabels } from "@/lib/auth/account-labels";
import type { ModelChoice } from "@/lib/auth/pro-auth";
import type { useModelConfig } from "@/lib/chat/use-model-config";
import { claudeApi } from "@/lib/plugins/claude-api";
import { failureText, type Status } from "./settings-ui";
import { resolveSourceInfo } from "./ModelKeyField";
import {
  type AuthOptionMode,
  type ProviderFamilyId,
  backendProviderFor,
  familyById,
  isOAuthActiveForFamily,
  isOAuthConnected,
} from "./provider-families";

export type AccountModel = AccountView["model"];

export type Choice = {
  readonly family: ProviderFamilyId;
  readonly authMode: AuthOptionMode;
  readonly model: string;
  readonly effort: string;
  readonly apiKey: string;
  readonly baseUrl: string;
  readonly detectedModels?: readonly ModelChoice[] | undefined;
};

function isKeySourceChanged(requiresKey: boolean, info: KeySourceInfo, authMode: AuthOptionMode): boolean {
  if (!requiresKey || authMode === "oauth" || authMode === "local") return false;
  if (!info.hasEnv && !info.hasSaved) return false;
  const activeSource = info.active === "environment" ? "environment" : "saved";
  return authMode !== activeSource;
}

function computeNeedsAuth(choice: Choice, keyState: KeyState, sourceInfo: KeySourceInfo, oauthConnected: boolean): boolean {
  if (choice.authMode === "local") return false;
  if (choice.authMode === "oauth") return !oauthConnected;
  const typedKey = choice.apiKey.trim().length > 0;
  if (keyState === "missing" && !typedKey) return true;
  return choice.authMode === "saved" && !sourceInfo.hasSaved && !typedKey;
}

function computeDirty(model: AccountModel, choice: Choice, backendProvider: string, keySourceChanged: boolean, oauthSwitched: boolean): boolean {
  if (choice.apiKey.trim().length > 0 || choice.baseUrl.trim().length > 0 || keySourceChanged || oauthSwitched) return true;
  return backendProvider !== model.current.provider || choice.model !== model.current.model || choice.effort !== model.current.effort;
}

function didOAuthSwitch(family: ProviderFamilyId, authMode: AuthOptionMode, oauthWasActive: boolean): boolean {
  const oauthSelected = authMode === "oauth";
  if (oauthSelected === oauthWasActive) return false;
  return oauthSelected || family === "anthropic";
}

export function deriveModelState(model: AccountModel, choice: Choice) {
  const family = familyById(choice.family);
  const backendProvider = backendProviderFor(choice.family, choice.authMode);
  const provider = model.providers.find((item) => item.id === backendProvider);
  const requiresKey = choice.authMode === "environment" || choice.authMode === "saved";
  const keyProviderId = family.keyProvider ?? backendProvider;
  const keyState: KeyState = family.keyProvider ? (model.keys[keyProviderId] ?? "missing") : "not_required";
  const sourceInfo = resolveSourceInfo(keyState, model.keySources?.[keyProviderId]);
  const oauthConnected = isOAuthConnected(choice.family, model.oauth, model.providers);
  const oauthSwitched = didOAuthSwitch(choice.family, choice.authMode, isOAuthActiveForFamily(choice.family, model.current.provider, model.oauth));
  const keySourceChanged = isKeySourceChanged(requiresKey, sourceInfo, choice.authMode);
  return {
    family,
    backendProvider,
    provider,
    models: choice.detectedModels ?? provider?.models ?? [],
    keyState,
    sourceInfo,
    oauthConnected,
    keySourceChanged,
    needsAuth: computeNeedsAuth(choice, keyState, sourceInfo, oauthConnected),
    dirty: computeDirty(model, choice, backendProvider, keySourceChanged, oauthSwitched),
  };
}

function buildSaveKeyPayload(choice: Choice, backendProvider: string, initialModel: string) {
  const apiKey = choice.apiKey.trim();
  const baseUrl = choice.baseUrl.trim();
  const keySource = choice.authMode === "environment" || choice.authMode === "saved" ? choice.authMode : undefined;
  return {
    provider: backendProvider,
    model: initialModel || "default",
    effort: choice.effort,
    ...(apiKey ? { apiKey } : {}),
    ...(keySource ? { keySource } : {}),
    ...(baseUrl ? { baseUrl } : {}),
    keyOnly: true as const,
  };
}

async function applyAuthBeforeSelect(
  choice: Choice,
  state: ReturnType<typeof deriveModelState>,
  initialModel: string,
  l: AccountLabels,
): Promise<string> {
  if (choice.authMode === "oauth") {
    if (choice.family === "anthropic") {
      const sw = await claudeApi.switchAuth("claude_pro");
      if (!sw.ok) throw new Error(sw.message || "Gagal mengaktifkan Claude Pro OAuth.");
    }
    return initialModel;
  }
  const hasMutation = Boolean(choice.apiKey.trim() || state.keySourceChanged || choice.baseUrl.trim());
  if (!hasMutation) return initialModel;
  const result = await accountApi.saveModel(buildSaveKeyPayload(choice, state.backendProvider, initialModel));
  if (!result.ok) throw new Error(failureText(result, l));
  return result.data.resolvedModel ?? initialModel;
}

export async function saveModelSelection(
  choice: Choice,
  state: ReturnType<typeof deriveModelState>,
  manual: readonly string[],
  select: ReturnType<typeof useModelConfig>["selectModel"],
  l: AccountLabels,
): Promise<string> {
  const addModels = manual.map((id) => id.trim()).filter(Boolean);
  const seedModel = choice.model.trim() || addModels[0] || state.models[0]?.id || "";
  const model = await applyAuthBeforeSelect(choice, state, seedModel, l);
  const res = await select({ provider: state.backendProvider, model, effort: choice.effort, addModels });
  if (!res.ok) throw new Error(l.notConfigured);
  return res.current.model || model;
}

export async function executeModelRemove(
  provider: string,
  modelId: string,
  select: ReturnType<typeof useModelConfig>["selectModel"],
  onDone: (newModel?: string) => void,
  setStatus: (status: Status) => void,
) {
  setStatus({ kind: "busy" });
  try {
    const res = await select({ provider, removeModels: [modelId] });
    if (res.ok) {
      onDone(res.current.model);
      setStatus({ kind: "ok", text: `Model ${modelId} berhasil dihapus.` });
    } else {
      setStatus({ kind: "error", text: "Gagal menghapus model." });
    }
  } catch (err) {
    setStatus({ kind: "error", text: err instanceof Error ? err.message : "Gagal menghapus model." });
  }
}

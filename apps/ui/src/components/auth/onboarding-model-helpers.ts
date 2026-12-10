import type { AuthLabels } from "@/lib/auth/labels";
import { detectOnboardingModels, saveModel, type Failure, type OnboardingState } from "@/lib/auth/pro-auth";
import { claudeApi } from "@/lib/plugins/claude-api";
import {
  type AuthOptionMode,
  backendProviderFor,
  familyOfProvider,
  isOAuthConnected,
} from "@/components/settings/provider-families";
import type { SetupForm } from "./SetupSteps";

export function onboardingKeySource(authMode: AuthOptionMode | undefined) {
  if (authMode === "environment" || authMode === "saved") return authMode;
  return undefined;
}

function validateOAuthOnboarding(form: SetupForm, state: OnboardingState): string | null {
  const familyId = familyOfProvider(form.provider);
  return isOAuthConnected(familyId, state.oauth, state.providers) ? null : "Hubungkan akun OAuth terlebih dahulu.";
}

function validateApiOnboarding(form: SetupForm, state: OnboardingState, t: AuthLabels): string | null {
  const keyMissing = (state.keys?.[form.provider] ?? "missing") === "missing";
  if (keyMissing && form.apiKey.length < 8) return t.keyRequired;
  if (form.model.trim() || form.apiKey.length >= 8) return null;
  return t.modelRequired;
}

export function validateOnboardingModel(form: SetupForm, state: OnboardingState, t: AuthLabels): string | null {
  if (form.authMode === "oauth") return validateOAuthOnboarding(form, state);
  if (form.authMode === "local" || form.provider === "ollama") return form.model.trim() ? null : t.modelRequired;
  return validateApiOnboarding(form, state, t);
}

function prefillProviderModel(state: OnboardingState) {
  const first = state.providers?.[0];
  const current = state.current;
  const provider = current ? current.provider : first?.id;
  const model = current?.model || first?.models[0]?.id;
  return { provider: provider || "", model: model || "" };
}

export function prefillOnboardingForm(state: OnboardingState): Partial<SetupForm> {
  return { ...prefillProviderModel(state), displayName: state.suggestedName ?? state.account.displayName };
}

export function detectPayloadForForm(form: SetupForm, backendProvider: string, authMode: AuthOptionMode) {
  const keySource = onboardingKeySource(authMode);
  const apiKey = form.apiKey.trim();
  const baseUrl = form.baseUrl?.trim();
  return {
    provider: backendProvider,
    ...(apiKey ? { apiKey } : {}),
    ...(keySource ? { keySource } : {}),
    ...(baseUrl ? { baseUrl } : {}),
  };
}

async function resolveOnboardingModelId(token: string, form: SetupForm, provider: string): Promise<string> {
  if (form.model.trim()) return form.model.trim();
  const mode = form.authMode ?? "saved";
  const detected = await detectOnboardingModels(token, detectPayloadForForm(form, provider, mode));
  if (!detected.ok) return "default";
  return detected.data.resolvedModel ?? detected.data.models[0]?.id ?? "default";
}

function buildSavePayload(form: SetupForm, provider: string, model: string) {
  const keySource = onboardingKeySource(form.authMode);
  const baseUrl = form.baseUrl?.trim();
  return {
    provider,
    model,
    ...(form.apiKey ? { apiKey: form.apiKey } : {}),
    ...(keySource ? { keySource } : {}),
    ...(baseUrl ? { baseUrl } : {}),
  };
}

export async function submitOnboardingModel(
  token: string,
  form: SetupForm,
): Promise<{ readonly ok: true; readonly provider: string; readonly model: string } | { readonly ok: false; readonly failure?: Failure; readonly message?: string }> {
  const familyId = familyOfProvider(form.provider);
  const provider = form.authMode ? backendProviderFor(familyId, form.authMode) : form.provider;
  if (familyId === "anthropic" && form.authMode === "oauth") {
    const sw = await claudeApi.switchAuth("claude_pro");
    if (!sw.ok) return { ok: false, message: sw.message || "Gagal mengaktifkan Claude Pro OAuth." };
  }
  const model = await resolveOnboardingModelId(token, form, provider);
  const saved = await saveModel(token, buildSavePayload(form, provider, model));
  return saved.ok ? { ok: true, provider, model } : { ok: false, failure: saved };
}

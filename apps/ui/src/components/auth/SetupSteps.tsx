"use client";

import * as React from "react";
import { Check } from "lucide-react";
import type { AuthLabels } from "@/lib/auth/labels";
import { detectOnboardingModels, type ModelChoice, type OnboardingState } from "@/lib/auth/pro-auth";
import { useI18n } from "@/lib/i18n";
import { readBrowserToken } from "@/lib/auth/session";
import { claudeApi } from "@/lib/plugins/claude-api";
import { cn } from "@/lib/utils";
import { ModelKeyField } from "@/components/settings/ModelKeyField";
import { ModelOAuthModals } from "@/components/settings/ModelOAuthModals";
import {
  type AuthOptionMode,
  type OAuthModalKind,
  PROVIDER_FAMILIES,
  type ProviderFamilyId,
  backendProviderFor,
  familyById,
  familyOfProvider,
  initialAuthModeFor,
} from "@/components/settings/provider-families";
import { Field } from "./AuthShell";
import { ModelIdField } from "./ModelIdField";
import { detectPayloadForForm } from "./onboarding-model-helpers";

export interface SetupForm {
  code: string; email: string; password: string; confirm: string;
  provider: string; model: string; apiKey: string; displayName: string;
  authMode?: AuthOptionMode;
  baseUrl?: string;
  detectedModels?: readonly ModelChoice[];
  skipped: boolean; accepted: boolean;
}
type Change = (patch: Partial<SetupForm>) => void;
interface StepProps { readonly form: SetupForm; readonly change: Change; readonly t: AuthLabels }

export function StepIndicator({ step, t }: { readonly step: number; readonly t: AuthLabels }) {
  const names = [t.stepAccount, t.stepModel, t.stepDone];
  return (
    <ol className="mb-6 flex items-center gap-2 text-xs" aria-label="progress">
      {names.map((name, index) => (
        <li key={name} className={cn("flex items-center gap-1.5", index <= step ? "text-foreground" : "text-muted-foreground")}
          aria-current={index === step ? "step" : undefined}>
          <span className={cn("flex size-5 items-center justify-center rounded-full border text-[10px]",
            index < step ? "border-transparent bg-[var(--brand-viper)] text-white" : index === step ? "border-foreground" : "border-border")}>
            {index < step ? <Check className="size-3" /> : index + 1}
          </span>
          {name}
          {index < names.length - 1 ? <span aria-hidden className="mx-1 h-px w-6 bg-border" /> : null}
        </li>
      ))}
    </ol>
  );
}

export function AccountStep({ form, change, t, showCode }: StepProps & { readonly showCode: boolean }) {
  const reveal = { show: t.showPassword, hide: t.hidePassword };
  return (
    <div className="space-y-4">
      {showCode ? <Field label={t.code} hint={t.codeHint} value={form.code} onChange={(e) => change({ code: e.target.value.toUpperCase() })} autoComplete="off" required /> : null}
      <Field label={t.email} hint={t.emailHint} type="email" value={form.email} onChange={(e) => change({ email: e.target.value })} autoComplete="email" autoFocus required />
      <Field label={t.password} hint={t.passwordHint} type="password" reveal={reveal} value={form.password} onChange={(e) => change({ password: e.target.value })} autoComplete="new-password" required />
      <Field label={t.passwordConfirm} type="password" reveal={reveal} value={form.confirm} onChange={(e) => change({ confirm: e.target.value })} autoComplete="new-password" required />
    </div>
  );
}

const selectClass = "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30";

function OnboardingModelSelect({ form, models, provider, t, change }: {
  readonly form: SetupForm; readonly models: readonly ModelChoice[];
  readonly provider: NonNullable<OnboardingState["providers"]>[number] | undefined;
  readonly t: AuthLabels; readonly change: Change;
}) {
  if (provider?.id === "ollama" && models.length > 0) {
    return <ModelIdField label={t.model} provider={provider} value={form.model} onChange={(model) => change({ model })} />;
  }
  if (models.length === 0) {
    return (
      <div className="space-y-1.5">
        <span className="text-sm font-medium">{t.model}</span>
        <div className="flex min-h-10 items-center rounded-lg border border-dashed border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
          Belum ada model — pilih sumber .env, masukkan API key, atau hubungkan OAuth lalu klik Deteksi Model.
        </div>
      </div>
    );
  }
  return (
    <label className="block space-y-1.5">
      <span className="text-sm font-medium">{t.model}</span>
      <select className={selectClass} value={form.model} onChange={(e) => change({ model: e.target.value })}>
        {models.map((m) => <option key={m.id} value={m.id}>{m.badge ? `${m.name} (${m.badge})` : m.name}</option>)}
      </select>
    </label>
  );
}

function resolveKeyInfoForStep(familyKeyProv: string | null, backendProvider: string, state: OnboardingState) {
  const keyProv = familyKeyProv ?? backendProvider;
  const keyState = familyKeyProv ? (state.keys?.[keyProv] ?? "missing") : "not_required";
  return { keyProv, keyState };
}

function deriveModelStepContext(form: SetupForm, state: OnboardingState) {
  const providers = state.providers ?? [];
  const familyId = familyOfProvider(form.provider || "anthropic");
  const family = familyById(familyId);
  const authMode = form.authMode ?? initialAuthModeFor(familyId, form.provider, state.keys ?? {}, state.keySources, state.oauth);
  const backendProvider = backendProviderFor(familyId, authMode);
  const provider = providers.find((p) => p.id === backendProvider);
  const { keyProv, keyState } = resolveKeyInfoForStep(family.keyProvider, backendProvider, state);
  return { providers, familyId, family, authMode, backendProvider, provider, keyProv, keyState, models: form.detectedModels ?? provider?.models ?? [] };
}

function useModelStepHandlers(form: SetupForm, state: OnboardingState, change: Change, onRefreshState?: () => Promise<void>) {
  const [oauthModal, setOAuthModal] = React.useState<OAuthModalKind | null>(null);
  const [detecting, setDetecting] = React.useState(false);
  const [detectMsg, setDetectMsg] = React.useState<string | null>(null);
  const ctx = deriveModelStepContext(form, state);

  const pickFamily = (nextFamily: ProviderFamilyId) => {
    const nextAuth = initialAuthModeFor(nextFamily, "", state.keys ?? {}, state.keySources, state.oauth);
    const nextProvId = backendProviderFor(nextFamily, nextAuth);
    setDetectMsg(null);
    change({ provider: nextProvId, authMode: nextAuth, model: ctx.providers.find((p) => p.id === nextProvId)?.models[0]?.id ?? "", apiKey: "", baseUrl: "", detectedModels: undefined });
  };
  const onAuthModeChange = (nextAuth: AuthOptionMode) => {
    const nextProvId = backendProviderFor(ctx.familyId, nextAuth);
    setDetectMsg(null);
    const clearSecrets = nextAuth === "environment" || nextAuth === "oauth" ? { apiKey: "", baseUrl: "" } : {};
    change({ provider: nextProvId, authMode: nextAuth, model: ctx.providers.find((p) => p.id === nextProvId)?.models[0]?.id ?? "", detectedModels: undefined, ...clearSecrets });
  };
  const handleDetect = async () => {
    setDetecting(true); setDetectMsg(null);
    const res = await detectOnboardingModels(readBrowserToken() ?? "", detectPayloadForForm(form, ctx.backendProvider, ctx.authMode));
    setDetecting(false);
    if (!res.ok) return setDetectMsg(res.message || "Gagal mendeteksi model.");
    setDetectMsg(`${res.data.models.length} model terdeteksi.`);
    change({ detectedModels: res.data.models, model: res.data.resolvedModel ?? res.data.models[0]?.id ?? "" });
  };
  const onOAuthConnected = async (kind: OAuthModalKind) => {
    if (kind === "claude") await claudeApi.switchAuth("claude_pro").catch(() => undefined);
    await onRefreshState?.();
  };
  return { oauthModal, setOAuthModal, detecting, detectMsg, ...ctx, pickFamily, onAuthModeChange, handleDetect, onOAuthConnected };
}

export function ModelStep({ form, change, t, state, onSkip, onRefreshState, busy }: StepProps & {
  readonly state: OnboardingState; readonly onSkip: () => void; readonly onRefreshState?: () => Promise<void>; readonly busy: boolean;
}) {
  const { t: allText } = useI18n();
  const h = useModelStepHandlers(form, state, change, onRefreshState);
  const envNotice = h.authMode === "environment" && h.keyState === "environment";

  return (
    <div className="space-y-4">
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t.provider}</span>
        <select className={selectClass} value={h.familyId} onChange={(e) => h.pickFamily(e.target.value as ProviderFamilyId)}>
          {PROVIDER_FAMILIES.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      </label>
      <OnboardingModelSelect form={form} models={h.models} provider={h.provider} t={t} change={change} />
      <ModelKeyField family={h.family} currentBackendProvider={h.backendProvider} keyState={h.keyState}
        sourceInfo={state.keySources?.[h.keyProv]} authMode={h.authMode} apiKey={form.apiKey} baseUrl={form.baseUrl ?? ""}
        endpoints={state.endpoints} oauth={state.oauth} providers={h.providers} detecting={h.detecting}
        onAuthModeChange={h.onAuthModeChange}
        onApiKeyChange={(apiKey) => change({ apiKey: apiKey.trim(), authMode: apiKey.trim() ? "saved" : h.authMode })}
        onBaseUrlChange={(baseUrl) => change({ baseUrl })} onDetect={() => void h.handleDetect()}
        onOpenOAuth={(k) => h.setOAuthModal(k)} l={allText.account} tAuth={{ showPassword: t.showPassword, hidePassword: t.hidePassword }} />
      {envNotice ? <p className="text-xs text-muted-foreground">{t.keyFromEnv}</p> : null}
      {h.detectMsg ? <p className="text-xs text-muted-foreground">{h.detectMsg}</p> : null}
      <div className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
        <p>{t.skipHint}</p>
        <button type="button" onClick={onSkip} disabled={busy} className="mt-1 font-medium text-foreground underline underline-offset-4 disabled:opacity-60">{t.skipModel}</button>
      </div>
      <ModelOAuthModals activeModal={h.oauthModal} onClose={() => { h.setOAuthModal(null); void onRefreshState?.(); }} onConnected={(k) => void h.onOAuthConnected(k)} />
    </div>
  );
}

function modelLabel(form: SetupForm, state: OnboardingState, t: AuthLabels): string {
  if (form.skipped || state.modelConfigured === false) return t.modelSkipped;
  const provider = state.providers?.find((p) => p.id === form.provider);
  const model = provider?.models.find((m) => m.id === form.model);
  return `${provider?.name ?? form.provider} · ${model?.name ?? form.model}`;
}

export function summaryRows(form: SetupForm, t: AuthLabels, state: OnboardingState): readonly [string, string][] {
  return [
    [t.summaryOwner, state.account.email ?? form.email],
    [t.summaryRole, t.roleOwner],
    [t.summaryModel, modelLabel(form, state, t)],
    [t.summaryDatabase, `${state.health?.database ?? "?"} · ${t.ready}`],
    [t.summaryPython, state.health?.python ? t.ready : t.unavailable],
  ];
}

export function ProfileStep({ form, change, t, state }: StepProps & { readonly state: OnboardingState }) {
  return (
    <div className="space-y-4">
      <Field label={t.displayName} hint={t.displayNameHint} value={form.displayName} onChange={(e) => change({ displayName: e.target.value })} autoComplete="name" autoFocus required />
      <div className="space-y-2">
        <p className="text-sm font-medium">{t.summaryTitle}</p>
        <dl className="divide-y divide-border rounded-lg border border-border text-sm">
          {summaryRows(form, t, state).map(([label, value]) => (
            <div key={label} className="flex justify-between gap-4 px-3 py-2">
              <dt className="text-muted-foreground">{label}</dt><dd className="truncate text-right font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <Terms form={form} change={change} t={t} />
    </div>
  );
}

function Terms({ form, change, t }: StepProps) {
  return (
    <fieldset className="space-y-2 rounded-lg border border-border p-3 text-sm">
      <legend className="px-1 font-medium">{t.termsTitle}</legend>
      <ul className="list-disc space-y-1 pl-5 text-muted-foreground">{t.termsItems.map((item) => <li key={item}>{item}</li>)}</ul>
      <label className="flex items-start gap-2 pt-1 font-medium">
        <input type="checkbox" checked={form.accepted} onChange={(e) => change({ accepted: e.target.checked })} className="mt-0.5 size-4 accent-[var(--brand-viper)]" />
        {t.termsAccept}
      </label>
    </fieldset>
  );
}

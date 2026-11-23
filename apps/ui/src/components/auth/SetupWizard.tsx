"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import type { AuthLabels } from "@/lib/auth/labels";
import { fetchSetupStatus, storeSession, submitSetup, takeCodeFromHash, type AuthResult, type SetupStatus } from "@/lib/auth/pro-auth";
import { AuthShell, FormError } from "./AuthShell";
import { AccountStep, ModelStep, StepIndicator, SummaryStep, type SetupForm } from "./SetupSteps";

const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;
const EMPTY: SetupForm = { code: "", displayName: "", username: "", password: "", confirm: "", provider: "", model: "", apiKey: "" };
const go = (path: string) => window.location.assign(new URL(path, window.location.origin).toString());

function accountError(form: SetupForm, status: SetupStatus, t: AuthLabels): string | null {
  if (status.codeRequired && !form.code.trim()) return t.codeHint;
  if (!form.displayName.trim()) return t.displayNameHint;
  if (!USERNAME.test(form.username)) return t.usernameHint;
  if (form.password.length < 8) return t.passwordHint;
  return form.password === form.confirm ? null : t.passwordMismatch;
}

function modelError(form: SetupForm, status: SetupStatus, t: AuthLabels): string | null {
  const keyMissing = (status.keys?.[form.provider] ?? "missing") === "missing";
  return !form.model || (keyMissing && form.apiKey.length < 8) ? t.apiKeyHint : null;
}

/** Client-side checks per step; the server validates everything again. */
export function stepError(step: number, form: SetupForm, status: SetupStatus, t: AuthLabels): string | null {
  if (step === 0) return accountError(form, status, t);
  return step === 1 ? modelError(form, status, t) : null;
}

/** Where to send the user back after a server-side rejection, and what to show. */
export function rejection(result: Extract<AuthResult, { ok: false }>, t: AuthLabels): { step: number; message: string } {
  if (result.code === "INVALID_CODE" || result.code === "INVALID_INPUT") return { step: 0, message: result.message || t.codeHint };
  if (result.code.startsWith("MODEL_") || result.code === "INVALID_MODEL") return { step: 1, message: result.message };
  return { step: 2, message: result.code === "UNREACHABLE" ? t.serverDown : result.message || t.genericError };
}

/** Login name derived from a display name: "Ardi M." -> "ardi-m"; empty when nothing usable remains. */
export function usernameFrom(name: string): string {
  const plain = name.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, ""); // é -> e, not e + "-"
  const slug = plain.replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+|-+$/g, "").slice(0, 32);
  return USERNAME.test(slug) ? slug : "";
}

/** Prefill: this computer's account name as owner name and username; the model core currently uses. */
function defaults(status: SetupStatus): Partial<SetupForm> {
  const name = status.suggestedName ?? "";
  return { displayName: name, username: usernameFrom(name), ...modelDefaults(status) };
}

function modelDefaults(status: SetupStatus): Partial<SetupForm> {
  if (status.current) return { provider: status.current.provider, model: status.current.model };
  const first = status.providers?.[0];
  return { provider: first?.id ?? "", model: first?.models[0]?.id ?? "" };
}

/** State and actions of the wizard; the component below only renders. */
function useSetupWizard(t: AuthLabels) {
  const [status, setStatus] = React.useState<SetupStatus | null>(null);
  const [form, setForm] = React.useState<SetupForm>(EMPTY);
  const [step, setStep] = React.useState(0);
  const [fromLauncher, setFromLauncher] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const change = React.useCallback((patch: Partial<SetupForm>) => setForm((current) => ({ ...current, ...patch })), []);

  React.useEffect(() => {
    const code = takeCodeFromHash();
    void fetchSetupStatus().then((loaded) => {
      if (loaded === null) return setError(t.serverDown);
      if (!loaded.needsSetup) return go("/login?reason=setup-done");
      setFromLauncher(Boolean(code)); setStatus(loaded); change({ code, ...defaults(loaded) });
    });
  }, [change, t]);

  const next = () => {
    const problem = status ? stepError(step, form, status, t) : t.serverDown;
    setError(problem);
    if (!problem) setStep(step + 1);
  };
  const back = () => { setError(null); setStep(step - 1); };
  const finish = async () => {
    setBusy(true); setError(null);
    const result = await submitSetup({ ...(form.code.trim() ? { code: form.code.trim() } : {}), username: form.username, displayName: form.displayName.trim(), password: form.password,
      model: { provider: form.provider, model: form.model, ...(form.apiKey ? { apiKey: form.apiKey } : {}) } });
    if (result.ok) { storeSession(result.token, result.expiresAt); go("/chat"); return; }
    if (result.code === "SETUP_DONE") { go("/login?reason=setup-done"); return; }
    const target = rejection(result, t);
    setBusy(false); setStep(target.step); setError(target.message);
  };
  return { status, form, step, fromLauncher, busy, error, change, next, back, finish };
}

/** /setup: first-run onboarding (owner account → AI model → summary), then straight into the chat. */
export function SetupWizard() {
  const { t } = useI18n();
  const wizard = useSetupWizard(t.auth);
  return (
    <AuthShell title={t.auth.setupTitle} subtitle={t.auth.setupSubtitle}>
      <StepIndicator step={wizard.step} t={t.auth} />
      {wizard.status === null ? <FormError message={wizard.error} /> : <WizardForm wizard={wizard} status={wizard.status} t={t.auth} />}
    </AuthShell>
  );
}

function WizardForm({ wizard, status, t }: { readonly wizard: ReturnType<typeof useSetupWizard>; readonly status: SetupStatus; readonly t: AuthLabels }) {
  const { form, step, busy, change } = wizard;
  const submit = (event: React.FormEvent) => { event.preventDefault(); if (step < 2) wizard.next(); else void wizard.finish(); };
  return (
    <form onSubmit={submit} className="space-y-5">
      {step === 0 ? <AccountStep form={form} change={change} t={t} showCode={Boolean(status.codeRequired) && !wizard.fromLauncher} /> : null}
      {step === 1 ? <ModelStep form={form} change={change} t={t} status={status} /> : null}
      {step === 2 ? <SummaryStep form={form} t={t} status={status} /> : null}
      {busy && form.apiKey ? <p className="text-sm text-muted-foreground">{t.checkingKey}</p> : null}
      <FormError message={wizard.error} />
      <div className="flex gap-2">
        {step > 0 ? <Button type="button" variant="outline" onClick={wizard.back} disabled={busy}>{t.back}</Button> : null}
        <Button type="submit" className="flex-1" disabled={busy}>{busy ? t.working : step < 2 ? t.next : t.finish}</Button>
      </div>
    </form>
  );
}

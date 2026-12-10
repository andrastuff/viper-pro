"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import type { AuthLabels } from "@/lib/auth/labels";
import { readBrowserToken } from "@/lib/auth/session";
import { completeOnboarding, fetchOnboarding, fetchSetupStatus, saveModel, storeSession, submitSetup, takeCodeFromHash,
  type Failure, type OnboardingState } from "@/lib/auth/pro-auth";
import { safeNavigate } from "@/lib/nav/safe-navigate";
import { AuthShell, FormError } from "./AuthShell";
import { AccountStep, ModelStep, ProfileStep, StepIndicator, type SetupForm } from "./SetupSteps";
import { prefillOnboardingForm, submitOnboardingModel, validateOnboardingModel } from "./onboarding-model-helpers";

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const EMPTY: SetupForm = { code: "", email: "", password: "", confirm: "", provider: "", model: "", apiKey: "", displayName: "", skipped: false, accepted: false };
const CONTINUE_LOGIN = "/login?reason=continue&next=%2Fsetup";

/**
 * Move away from the wizard, but never to a place it just came from: /setup -> /chat -> /setup is the loop the
 * server-side bounce guard cannot see. Returns the message to show when the destination was refused.
 */
function navigateOrExplain(path: string, t: AuthLabels): string | null {
  const outcome = safeNavigate(path);
  if (outcome.kind === "blocked") return t.loopBlocked;
  return outcome.kind === "invalid" ? t.genericError : null;
}

export function accountError(form: SetupForm, codeRequired: boolean, t: AuthLabels): string | null {
  if (codeRequired && !form.code.trim()) return t.codeHint;
  if (!EMAIL.test(form.email.trim())) return t.emailInvalid;
  if (form.password.length < 8) return t.passwordHint;
  return form.password === form.confirm ? null : t.passwordMismatch;
}

export function modelError(form: SetupForm, state: OnboardingState, t: AuthLabels): string | null {
  return validateOnboardingModel(form, state, t);
}

/** Server step -> wizard step index (0 account, 1 model, 2 name + finish). */
export const stepIndex = (step: OnboardingState["step"]) => (step === "model" ? 1 : 2);

/** Prefill from the stored progress: the model core uses now, the computer's account name. */
function prefill(state: OnboardingState): Partial<SetupForm> {
  return prefillOnboardingForm(state);
}

export function failureMessage(failure: Failure, t: AuthLabels): string {
  return failure.code === "UNREACHABLE" ? t.serverDown : failure.message || t.genericError;
}

/** State and actions; the server keeps the progress, so a reload or a later sign-in resumes at the right step. */
function useSetupWizard(t: AuthLabels) {
  const [form, setForm] = React.useState<SetupForm>(EMPTY);
  const [step, setStep] = React.useState(-1); // -1 = loading
  const [state, setState] = React.useState<OnboardingState | null>(null);
  const [codeRequired, setCodeRequired] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  // The hash is consumed once. React Strict Mode and language changes can rerun the effect.
  const setupCode = React.useRef<string | null>(null);
  const change = React.useCallback((patch: Partial<SetupForm>) => setForm((current) => ({ ...current, ...patch })), []);
  // A refused navigation (the destination was already opened moments ago) becomes a visible message, not a reload loop.
  const goOrShow = React.useCallback((path: string): void => { const problem = navigateOrExplain(path, t); if (problem) setError(problem); }, [t]);

  const resume = React.useCallback(async (token: string, resumed: boolean) => {
    const result = await fetchOnboarding(token);
    if (!result.ok) return result.code === "AUTHENTICATION_REQUIRED" ? goOrShow(CONTINUE_LOGIN) : setError(failureMessage(result, t));
    if (result.data.step === "done") return goOrShow("/chat");
    setState(result.data); change(prefill(result.data)); setStep(stepIndex(result.data.step));
    if (resumed) setNotice(t.resumed);
  }, [change, goOrShow, t]);

  React.useEffect(() => {
    if (setupCode.current === null) setupCode.current = takeCodeFromHash();
    const code = setupCode.current;
    let cancelled = false;
    void fetchSetupStatus().then((status) => {
      if (cancelled) return;
      if (status === null) return setError(t.serverDown);
      if (!status.needsSetup) return goOrShow("/chat");
      if (status.phase === "continue") { const token = readBrowserToken(); return token ? void resume(token, true) : goOrShow(CONTINUE_LOGIN); }
      setCodeRequired(Boolean(status.codeRequired));
      if (code) change({ code });
      setError(null); setStep(0);
    });
    return () => { cancelled = true; };
  }, [change, goOrShow, resume, t]);

  const refreshState = React.useCallback(async () => {
    const token = readBrowserToken();
    if (!token) return;
    const result = await fetchOnboarding(token);
    if (!result.ok || result.data.step === "done") return;
    setState(result.data);
    const provModels = result.data.providers?.find((p) => p.id === (form.provider || result.data.current?.provider))?.models ?? [];
    if (!form.model && provModels[0]?.id) change({ model: provModels[0].id });
  }, [change, form.model, form.provider]);

  const submitStep = useStepActions({ form, state, codeRequired, t, resume, go: goOrShow, setStep, setError, setNotice, change });
  const run = async (action: number | "skip") => { setBusy(true); setError(null); await submitStep(action); setBusy(false); };
  return { form, step, state, codeRequired, busy, error, notice, change, refreshState, next: () => run(step), skip: () => run("skip") };
}

interface StepDeps {
  readonly form: SetupForm; readonly state: OnboardingState | null; readonly codeRequired: boolean; readonly t: AuthLabels;
  readonly resume: (token: string, resumed: boolean) => Promise<void>;
  readonly go: (path: string) => void;
  readonly setStep: (step: number) => void; readonly setError: (error: string | null) => void; readonly setNotice: (notice: string | null) => void;
  readonly change: (patch: Partial<SetupForm>) => void;
}

/** What "Next" (or "skip") does on each step: validate, save on the server, move on. */
function useStepActions(deps: StepDeps) {
  return async (action: number | "skip") => {
    const token = readBrowserToken() ?? "";
    if (action === 0) return createAccount(deps);
    if (action === "skip") return skipModel(token, deps);
    if (action === 1 && deps.state) return chooseModel(token, deps);
    return finish(token, deps);
  };
}

async function chooseModel(token: string, deps: StepDeps) {
  const { form, t } = deps;
  const problem = modelError(form, deps.state!, t); if (problem) return deps.setError(problem);
  const res = await submitOnboardingModel(token, form);
  if (!res.ok) return deps.setError(res.failure ? failureMessage(res.failure, t) : (res.message ?? t.genericError));
  deps.change({ skipped: false, provider: res.provider, model: res.model }); deps.setStep(2);
}

async function skipModel(token: string, deps: StepDeps) {
  const saved = await saveModel(token, { skip: true });
  if (!saved.ok) return deps.setError(failureMessage(saved, deps.t));
  deps.change({ skipped: true, apiKey: "" }); deps.setStep(2);
}

async function finish(token: string, deps: StepDeps) {
  const { form, t } = deps;
  if (!form.displayName.trim()) return deps.setError(t.displayNameRequired);
  if (!form.accepted) return deps.setError(t.termsRequired);
  const done = await completeOnboarding(token, form.displayName.trim(), deps.state?.termsVersion ?? "");
  if (done.ok) return deps.go("/chat");
  return deps.setError(failureMessage(done, t));
}

async function createAccount(deps: StepDeps) {
  const { form, t } = deps;
  const problem = accountError(form, deps.codeRequired, t);
  if (problem) return deps.setError(problem);
  const result = await submitSetup({ email: form.email.trim().toLowerCase(), password: form.password, ...(form.code.trim() ? { code: form.code.trim() } : {}) });
  if (!result.ok) return result.code === "SETUP_DONE" ? deps.go(CONTINUE_LOGIN) : deps.setError(failureMessage(result, t));
  storeSession(result.token, result.expiresAt);
  deps.setNotice(null);
  await deps.resume(result.token, false);
}

/** /setup: owner account → AI model → name, each saved on the server, then the chat (only after the last step). */
export function SetupWizard() {
  const { t } = useI18n();
  return <SetupScreen labels={t.auth} />;
}

/** The wizard body, separating the labels hook from the page shell to keep each function small and single-purpose. */
function SetupScreen({ labels }: { readonly labels: AuthLabels }) {
  const wizard = useSetupWizard(labels);
  return (
    <AuthShell title={labels.setupTitle} subtitle={labels.setupSubtitle}>
      <StepIndicator step={Math.max(0, wizard.step)} t={labels} />
      {wizard.step < 0 ? <FormError message={wizard.error} /> : <WizardForm wizard={wizard} t={labels} />}
    </AuthShell>
  );
}

function StepBody({ wizard, t }: { readonly wizard: ReturnType<typeof useSetupWizard>; readonly t: AuthLabels }) {
  const { form, step, change, state } = wizard;
  if (step === 0) return <AccountStep form={form} change={change} t={t} showCode={wizard.codeRequired} />;
  if (!state) return null;
  return step === 1 ? <ModelStep form={form} change={change} t={t} state={state} onSkip={() => void wizard.skip()} onRefreshState={() => wizard.refreshState()} busy={wizard.busy} />
    : <ProfileStep form={form} change={change} t={t} state={state} />;
}

function WizardForm({ wizard, t }: { readonly wizard: ReturnType<typeof useSetupWizard>; readonly t: AuthLabels }) {
  const { form, step, busy } = wizard;
  return (
    <form onSubmit={(event) => { event.preventDefault(); void wizard.next(); }} className="space-y-5">
      {wizard.notice ? <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">{wizard.notice}</p> : null}
      <StepBody wizard={wizard} t={t} />
      {busy && step === 1 && form.apiKey ? <p className="text-sm text-muted-foreground">{t.checkingKey}</p> : null}
      <FormError message={wizard.error} />
      <Button type="submit" className="w-full" disabled={busy || (step === 2 && !form.accepted)}>{busy ? t.working : step < 2 ? t.next : t.start}</Button>
    </form>
  );
}

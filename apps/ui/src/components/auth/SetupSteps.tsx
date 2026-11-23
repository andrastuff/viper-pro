"use client";

import * as React from "react";
import { Check } from "lucide-react";
import type { AuthLabels } from "@/lib/auth/labels";
import type { OnboardingState } from "@/lib/auth/pro-auth";
import { cn } from "@/lib/utils";
import { Field } from "./AuthShell";

export interface SetupForm {
  code: string; email: string; password: string; confirm: string;
  provider: string; model: string; apiKey: string; displayName: string;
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

/** Step 1: the owner account. Creating it saves progress: closing the browser later resumes at step 2 after sign-in. */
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

function keyHint(state: string, t: AuthLabels): string {
  if (state === "environment") return t.keyFromEnv;
  return state === "saved" ? t.keySaved : t.apiKeyHint;
}

/** Step 2: provider, model and API key (optional when the server already has one). */
export function ModelStep({ form, change, t, state }: StepProps & { readonly state: OnboardingState }) {
  const providers = state.providers ?? [];
  const models = providers.find((p) => p.id === form.provider)?.models ?? [];
  const keyState = state.keys?.[form.provider] ?? "missing";
  const pickProvider = (id: string) => change({ provider: id, model: providers.find((p) => p.id === id)?.models[0]?.id ?? "", apiKey: "" });
  return (
    <div className="space-y-4">
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t.provider}</span>
        <select className={selectClass} value={form.provider} onChange={(e) => pickProvider(e.target.value)}>
          {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t.model}</span>
        <select className={selectClass} value={form.model} onChange={(e) => change({ model: e.target.value })}>
          {models.map((m) => <option key={m.id} value={m.id}>{m.badge ? `${m.name} (${m.badge})` : m.name}</option>)}
        </select>
      </label>
      <Field label={t.apiKey} type="password" reveal={{ show: t.showPassword, hide: t.hidePassword }} value={form.apiKey}
        onChange={(e) => change({ apiKey: e.target.value.trim() })} autoComplete="off" hint={keyHint(keyState, t)} required={keyState === "missing"} />
    </div>
  );
}

function modelLabel(form: SetupForm, state: OnboardingState): string {
  const provider = state.providers?.find((p) => p.id === form.provider);
  const model = provider?.models.find((m) => m.id === form.model);
  return `${provider?.name ?? form.provider} · ${model?.name ?? form.model}`;
}

export function summaryRows(form: SetupForm, t: AuthLabels, state: OnboardingState): readonly [string, string][] {
  return [
    [t.summaryOwner, state.account.email ?? form.email],
    [t.summaryModel, modelLabel(form, state)],
    [t.summaryDatabase, `${state.health?.database ?? "?"} · ${t.ready}`],
    [t.summaryPython, state.health?.python ? t.ready : t.unavailable],
  ];
}

/** Step 3: the name shown in the chat (prefilled from the computer's account), then finish. */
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
    </div>
  );
}

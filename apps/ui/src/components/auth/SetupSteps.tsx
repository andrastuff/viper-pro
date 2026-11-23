"use client";

import * as React from "react";
import { Check } from "lucide-react";
import type { AuthLabels } from "@/lib/auth/labels";
import type { SetupStatus } from "@/lib/auth/pro-auth";
import { cn } from "@/lib/utils";
import { Field } from "./AuthShell";

export interface SetupForm {
  code: string; displayName: string; username: string; password: string; confirm: string;
  provider: string; model: string; apiKey: string;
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
  return (
    <div className="space-y-4">
      {!showCode ? null : <Field label={t.code} hint={t.codeHint} value={form.code} onChange={(e) => change({ code: e.target.value.toUpperCase() })} autoComplete="off" required />}
      <Field label={t.displayName} hint={form.displayName ? t.displayNameHint : undefined} value={form.displayName} onChange={(e) => change({ displayName: e.target.value })} autoComplete="name" required />
      <Field label={t.username} hint={t.usernameHint} value={form.username} onChange={(e) => change({ username: e.target.value.toLowerCase() })} autoComplete="username" required />
      <Field label={t.password} hint={t.passwordHint} type="password" autoFocus value={form.password} onChange={(e) => change({ password: e.target.value })} autoComplete="new-password" required />
      <Field label={t.passwordConfirm} type="password" value={form.confirm} onChange={(e) => change({ confirm: e.target.value })} autoComplete="new-password" required />
    </div>
  );
}

const selectClass = "h-10 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30";

export function ModelStep({ form, change, t, status }: StepProps & { readonly status: SetupStatus }) {
  const providers = status.providers ?? [];
  const models = providers.find((p) => p.id === form.provider)?.models ?? [];
  const keyState = status.keys?.[form.provider] ?? "missing";
  return (
    <div className="space-y-4">
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t.provider}</span>
        <select className={selectClass} value={form.provider}
          onChange={(e) => change({ provider: e.target.value, model: providers.find((p) => p.id === e.target.value)?.models[0]?.id ?? "", apiKey: "" })}>
          {providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t.model}</span>
        <select className={selectClass} value={form.model} onChange={(e) => change({ model: e.target.value })}>
          {models.map((m) => <option key={m.id} value={m.id}>{m.badge ? `${m.name} (${m.badge})` : m.name}</option>)}
        </select>
      </label>
      <Field label={t.apiKey} type="password" value={form.apiKey} onChange={(e) => change({ apiKey: e.target.value.trim() })} autoComplete="off"
        hint={keyState === "environment" ? t.keyFromEnv : keyState === "saved" ? t.keySaved : t.apiKeyHint} required={keyState === "missing"} />
    </div>
  );
}

function modelLabel(form: SetupForm, status: SetupStatus): string {
  const provider = status.providers?.find((p) => p.id === form.provider);
  const model = provider?.models.find((m) => m.id === form.model);
  return `${provider?.name ?? form.provider} · ${model?.name ?? form.model}`;
}

export function summaryRows(form: SetupForm, t: AuthLabels, status: SetupStatus): readonly [string, string][] {
  return [
    [t.summaryOwner, `${form.displayName} (@${form.username})`],
    [t.summaryModel, modelLabel(form, status)],
    [t.summaryDatabase, `${status.health?.database ?? "?"} · ${t.ready}`],
    [t.summaryPython, status.health?.python ? t.ready : t.unavailable],
  ];
}

export function SummaryStep({ form, t, status }: Omit<StepProps, "change"> & { readonly status: SetupStatus }) {
  const rows = summaryRows(form, t, status);
  return (
    <div className="space-y-3">
      <p className="text-sm font-medium">{t.summaryTitle}</p>
      <dl className="divide-y divide-border rounded-lg border border-border text-sm">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-4 px-3 py-2">
            <dt className="text-muted-foreground">{label}</dt><dd className="truncate text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

"use client";

import * as React from "react";
import { AlertTriangle, Cpu, Plus, X } from "lucide-react";
import { Field } from "@/components/auth/AuthShell";
import { ModelIdField } from "@/components/auth/ModelIdField";
import { Button } from "@/components/ui/button";
import { accountApi, type AccountView, type KeyState } from "@/lib/auth/account-api";
import type { AccountLabels } from "@/lib/auth/account-labels";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useModelConfig } from "@/lib/chat/use-model-config";
import { BusyLabel, Pill, SettingsCard, StatusText, failureText, selectClass, useStatus } from "./settings-ui";

type Model = AccountView["model"];
type ModelSectionProps = { readonly model: Model; readonly onSaved: () => void; readonly canManageKeys: boolean };

export function ModelSection(props: ModelSectionProps) {
  const { catalog, loading, error, selectModel } = useModelConfig();
  const configured = catalog.providers.some(provider => provider.id === catalog.current.provider && provider.enabled);
  const model = loading || error ? props.model : { ...props.model, configured, current: catalog.current, providers: catalog.providers };
  return <ModelForm key={`${model.current.provider}:${model.current.model}`} {...props} model={model} selectModel={selectModel} />;
}

function ModelForm({ model, onSaved, canManageKeys, selectModel }: ModelSectionProps & {
  readonly selectModel: ReturnType<typeof useModelConfig>["selectModel"];
}) {
  const { t } = useI18n();
  const [manual, setManual] = React.useState<string[]>([]);
  const l = t.account;
  const [choice, setChoice] = React.useState({ provider: model.current.provider, model: model.current.model, effort: model.current.effort, apiKey: "" });
  const [status, setStatus] = useStatus();
  const { provider, keyState, needsKey, dirty } = derive(model, choice);
  const pickProvider = (id: string) => {
    const next = model.providers.find((item) => item.id === id);
    setManual([]);
    setChoice({ ...choice, provider: id, model: id === model.current.provider ? model.current.model : next?.models[0]?.id ?? "", apiKey: "" });
  };
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (needsKey) return setStatus({ kind: "error", text: l.apiKeyRequired });
    setStatus({ kind: "busy" });
    try {
      await saveSelection(choice, manual, selectModel, l);
    } catch (error) {
      return setStatus({ kind: "error", text: error instanceof Error ? error.message : l.notConfigured });
    }
    setManual([]);
    setChoice((current) => ({ ...current, apiKey: "" }));
    setStatus({ kind: "ok", text: l.modelSaved });
    onSaved();
  };
  return (
    <form onSubmit={save}>
      <SettingsCard id="model" icon={<Cpu />} title={l.modelTitle} description={l.modelDesc}
        footer={<><StatusText status={status} />
          <Button type="submit" size="sm" disabled={(!dirty && !manual.some(id => id.trim())) || status.kind === "busy"}><BusyLabel busy={status.kind === "busy"} idle={l.save} working={l.checkingKey} /></Button></>}>
        {!model.configured ? <Warning text={l.notConfigured} /> : null}
        <ProviderPicker model={model} selected={choice.provider} onPick={pickProvider} l={l} />
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <ModelChoiceField label={l.model} provider={provider} value={choice.model} onChange={(value) => setChoice({ ...choice, model: value })} />
          <Select label={l.effort} value={choice.effort} onChange={(value) => setChoice({ ...choice, effort: value })}
            options={model.efforts.map((item) => ({ value: item.id, label: item.name }))} />
        </div>
        <ManualModels values={manual} onChange={setManual} label={t.account.addModel} removeLabel={t.account.removeModel} />
        {canManageKeys ? <ApiKeyInput provider={provider} keyState={keyState} apiKey={choice.apiKey} onChange={(apiKey) => setChoice({ ...choice, apiKey })} l={l} tAuth={t.auth} /> : null}
      </SettingsCard>
    </form>
  );
}

async function saveSelection(choice: Choice, manual: readonly string[], select: ReturnType<typeof useModelConfig>["selectModel"], l: AccountLabels) {
  const { provider, effort } = choice;
  const addModels = manual.map(id => id.trim()).filter(Boolean);
  const model = choice.model.trim() || addModels[0] || "";
  const apiKey = choice.apiKey.trim();
  if (apiKey) {
    const result = await accountApi.saveModel({ provider, model, effort, apiKey, keyOnly: true });
    if (!result.ok) throw new Error(failureText(result, l));
  }
  const result = await select({ provider, model, effort, addModels });
  if (!result.ok) throw new Error(l.notConfigured);
}

function ManualModels({ values, onChange, label, removeLabel }: {
  readonly values: readonly string[]; readonly onChange: (values: string[]) => void;
  readonly label: string; readonly removeLabel: string;
}) {
  return (
    <div className="mt-4 space-y-2">
      {values.map((value, index) => (
        <div className="flex items-end gap-2" key={index}>
          <div className="min-w-0 flex-1">
            <Field label={`Model ID ${index + 1}`} value={value} autoComplete="off" spellCheck={false} maxLength={128}
              onChange={event => onChange(values.map((item, at) => at === index ? event.target.value : item))} />
          </div>
          <Button type="button" variant="ghost" size="icon" aria-label={removeLabel}
            onClick={() => onChange(values.filter((_item, at) => at !== index))}><X /></Button>
        </div>
      ))}
      <Button type="button" variant="outline" size="sm" disabled={values.length >= 12}
        onClick={() => onChange([...values, ""])}><Plus /> {label}</Button>
    </div>
  );
}

function ApiKeyInput({ provider, keyState, apiKey, onChange, l, tAuth }: {
  readonly provider?: AccountView["model"]["providers"][number]; readonly keyState: KeyState; readonly apiKey: string;
  readonly onChange: (val: string) => void; readonly l: AccountLabels; readonly tAuth: { readonly showPassword: string; readonly hidePassword: string };
}) {
  if (provider?.requiresApiKey === false) return null;
  return (
    <div className="mt-4">
      <Field label={l.apiKey} type="password" autoComplete="off" spellCheck={false} value={apiKey} placeholder={keyState === "missing" ? "sk-…" : "••••••••••••"}
        onChange={(event) => onChange(event.target.value)} reveal={{ show: tAuth.showPassword, hide: tAuth.hidePassword }}
        hint={keyState === "missing" ? l.apiKeyRequired : l.apiKeyHint} />
    </div>
  );
}

type Choice = { readonly provider: string; readonly model: string; readonly effort: string; readonly apiKey: string };

function ModelChoiceField({ label, provider, value, onChange }: {
  readonly label: string; readonly provider: Model["providers"][number] | undefined;
  readonly value: string; readonly onChange: (value: string) => void;
}) {
  if (provider?.customModel) return <ModelIdField label={label} provider={provider} value={value} onChange={onChange} />;
  return <Select label={label} value={value} onChange={onChange}
    options={(provider?.models ?? []).map((item) => ({ value: item.id, label: item.badge ? `${item.name} · ${item.badge}` : item.name }))} />;
}

function derive(model: Model, choice: Choice) {
  const keyState: KeyState = model.keys[choice.provider] ?? "missing";
  const typedKey = choice.apiKey.trim().length > 0;
  const { current } = model;
  return {
    provider: model.providers.find((item) => item.id === choice.provider) ?? model.providers[0],
    keyState,
    needsKey: keyState === "missing" && !typedKey,
    dirty: typedKey || choice.provider !== current.provider || choice.model !== current.model || choice.effort !== current.effort,
  };
}

function ProviderPicker({ model, selected, onPick, l }: { readonly model: Model; readonly selected: string; readonly onPick: (id: string) => void; readonly l: AccountLabels }) {
  const keyText = { environment: l.keyEnvironment, saved: l.keySaved, missing: l.keyMissing, not_required: null } as const;
  return (
    <div role="radiogroup" aria-label={l.provider} className="grid gap-2.5 sm:grid-cols-3">
      {model.providers.map((item) => {
        const state: KeyState = model.keys[item.id] ?? "missing";
        const active = item.id === selected;
        return (
          <button key={item.id} type="button" role="radio" aria-checked={active} onClick={() => onPick(item.id)}
            className={cn("group flex flex-col items-start gap-2 rounded-xl border p-3.5 text-left outline-none transition-all focus-visible:ring-4 focus-visible:ring-[var(--brand-viper)]/15",
              active ? "border-[var(--brand-viper)] bg-[var(--brand-viper)]/[0.06] shadow-sm shadow-[var(--brand-viper)]/10" : "border-border/80 hover:border-input hover:bg-muted/40")}>
            <span className="flex w-full items-center justify-between gap-2">
              <span className="text-sm font-semibold">{item.name}</span>
              <span aria-hidden className={cn("size-4 rounded-full border-2 transition-colors", active ? "border-[var(--brand-viper)] bg-[var(--brand-viper)] shadow-[inset_0_0_0_3px_var(--card)]" : "border-muted-foreground/40")} />
            </span>
            {keyText[state] ? <Pill tone={state === "missing" ? "muted" : "good"}>{keyText[state]}</Pill> : null}
          </button>
        );
      })}
    </div>
  );
}

function Select({ label, value, options, onChange }: {
  readonly label: string; readonly value: string; readonly options: readonly { value: string; label: string }[]; readonly onChange: (value: string) => void;
}) {
  const id = React.useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-xs font-medium tracking-wide text-foreground/80">{label}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className={selectClass}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  );
}

function Warning({ text }: { readonly text: string }) {
  return (
    <div role="status" className="mb-4 flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-sm text-amber-800 dark:text-amber-300">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span>{text}</span>
    </div>
  );
}

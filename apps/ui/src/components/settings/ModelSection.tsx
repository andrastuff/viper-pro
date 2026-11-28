"use client";

import * as React from "react";
import { AlertTriangle, Code2, Cpu, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { Field } from "@/components/auth/AuthShell";
import { ModelIdField } from "@/components/auth/ModelIdField";
import { Button } from "@/components/ui/button";
import { accountApi, type AccountView, type KeyState } from "@/lib/auth/account-api";
import type { AccountLabels } from "@/lib/auth/account-labels";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useModelConfig } from "@/lib/chat/use-model-config";
import { BusyLabel, Pill, SettingsCard, StatusText, type Status, failureText, selectClass, useStatus } from "./settings-ui";
import { ModelConfigDialog } from "./ModelConfigDialog";

type Model = AccountView["model"];
type ModelSectionProps = { readonly model: Model; readonly onSaved: () => void; readonly canManageKeys: boolean };

export function ModelSection(props: ModelSectionProps) {
  const { catalog, selectModel, syncModels, getModelConfig, saveModelConfig } = useModelConfig();
  const configured = catalog.providers.some((provider) => provider.id === catalog.current.provider && provider.enabled);
  const model = {
    ...props.model,
    configured: catalog.providers.length > 0 ? configured : props.model.configured,
    current: catalog.current ?? props.model.current,
    providers: catalog.providers.length > 0 ? catalog.providers : props.model.providers,
  };
  return (
    <ModelForm
      {...props}
      model={model}
      selectModel={selectModel}
      syncModels={syncModels}
      getModelConfig={getModelConfig}
      saveModelConfig={saveModelConfig}
    />
  );
}

function ModelActionButtons({ onSync, syncing, onOpenConfig }: {
  readonly onSync: () => void; readonly syncing: boolean; readonly onOpenConfig: () => void;
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" onClick={onSync} disabled={syncing}>
        <RefreshCw className={cn("size-3.5 mr-1.5", syncing && "animate-spin")} />
        {syncing ? "Menyinkronkan..." : "Sinkronkan Model dari API"}
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={onOpenConfig}>
        <Code2 className="size-3.5 mr-1.5" />
        Editor Konfigurasi (JSON)
      </Button>
    </div>
  );
}

function pickProviderChoice(id: string, model: Model, setChoice: React.Dispatch<React.SetStateAction<Choice>>, setManual: React.Dispatch<React.SetStateAction<string[]>>) {
  setManual([]);
  const target = model.providers.find((p) => p.id === id);
  const defaultModel = target?.models[0]?.id ?? "";
  setChoice((prev) => ({ ...prev, provider: id, model: id === model.current.provider ? model.current.model : defaultModel, apiKey: "" }));
}

function ModelSelectionFields({ l, provider, choice, setChoice, efforts }: {
  readonly l: AccountLabels; readonly provider: Model["providers"][number] | undefined;
  readonly choice: Choice; readonly setChoice: React.Dispatch<React.SetStateAction<Choice>>;
  readonly efforts: readonly { readonly id: string; readonly name: string }[];
}) {
  return (
    <div className="mt-5 grid gap-4 sm:grid-cols-2">
      <ModelChoiceField label={l.model} provider={provider} value={choice.model} onChange={(val) => setChoice((c) => ({ ...c, model: val }))} />
      <Select label={l.effort} value={choice.effort} onChange={(val) => setChoice((c) => ({ ...c, effort: val }))} options={efforts.map((i) => ({ value: i.id, label: i.name }))} />
    </div>
  );
}

function ModelForm({ model, onSaved, canManageKeys, selectModel, syncModels, getModelConfig, saveModelConfig }: ModelSectionProps & {
  readonly selectModel: ReturnType<typeof useModelConfig>["selectModel"];
  readonly syncModels: ReturnType<typeof useModelConfig>["syncModels"];
  readonly getModelConfig: ReturnType<typeof useModelConfig>["getModelConfig"];
  readonly saveModelConfig: ReturnType<typeof useModelConfig>["saveModelConfig"];
}) {
  const { t, locale } = useI18n();
  const [manual, setManual] = React.useState<string[]>([]);
  const [configOpen, setConfigOpen] = React.useState(false);
  const [syncing, setSyncing] = React.useState(false);
  const l = t.account;
  const [choice, setChoice] = React.useState({ provider: model.current.provider, model: model.current.model, effort: model.current.effort, apiKey: "" });
  const [status, setStatus] = useStatus();
  const { provider, keyState, needsKey, dirty } = derive(model, choice);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (needsKey) return setStatus({ kind: "error", text: l.apiKeyRequired });
    setStatus({ kind: "busy" });
    try { await saveSelection(choice, manual, selectModel, l); }
    catch (err) { return setStatus({ kind: "error", text: err instanceof Error ? err.message : l.notConfigured }); }
    setManual([]); setChoice((c) => ({ ...c, apiKey: "" })); setStatus({ kind: "ok", text: l.modelSaved }); onSaved();
  };

  const handleSync = async () => {
    setSyncing(true); setStatus({ kind: "busy" });
    try {
      const res = await syncModels(choice.provider);
      setStatus({ kind: "ok", text: res.message || (locale === "en" ? "Models synced from API." : "Model berhasil disinkronkan dari API.") }); onSaved();
    } catch (err) { setStatus({ kind: "error", text: err instanceof Error ? err.message : (locale === "en" ? "Failed to sync models." : "Gagal menyinkronkan model.") }); }
    finally { setSyncing(false); }
  };

  const removeCustom = (id: string) => executeRemove(choice.provider, id, selectModel, (m) => { if (m && choice.model === id) setChoice((c) => ({ ...c, model: m })); onSaved(); }, setStatus, locale === "en");

  return (
    <form onSubmit={save}>
      <SettingsCard id="model" icon={<Cpu />} title={l.modelTitle} description={l.modelDesc}
        footer={<><StatusText status={status} /><Button type="submit" size="sm" disabled={(!dirty && !manual.some((id) => id.trim())) || status.kind === "busy"}><BusyLabel busy={status.kind === "busy"} idle={l.save} working={l.checkingKey} /></Button></>}>
        {!model.configured ? <Warning text={l.notConfigured} /> : null}
        <ProviderPicker model={model} selected={choice.provider} onPick={(id) => pickProviderChoice(id, model, setChoice, setManual)} l={l} />
        <ModelSelectionFields l={l} provider={provider} choice={choice} setChoice={setChoice} efforts={model.efforts} />
        {!isSubscriptionProvider(choice.provider) ? <ModelActionButtons onSync={handleSync} syncing={syncing} onOpenConfig={() => setConfigOpen(true)} /> : null}
        <SavedCustomModels models={(provider?.models ?? []).filter((m) => m.isCustom)} onRemove={removeCustom} />
        {!isSubscriptionProvider(choice.provider) ? <ManualModels values={manual} onChange={setManual} label={t.account.addModel} removeLabel={t.account.removeModel} /> : null}
        {canManageKeys ? <ApiKeyInput provider={provider} keyState={keyState} apiKey={choice.apiKey} onChange={(apiKey) => setChoice({ ...choice, apiKey })} l={l} tAuth={t.auth} /> : null}
      </SettingsCard>
      <ModelConfigDialog isOpen={configOpen} onClose={() => setConfigOpen(false)} onSaved={onSaved} getModelConfig={getModelConfig} saveModelConfig={saveModelConfig} />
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

async function executeRemove(
  provider: string, modelId: string, select: ReturnType<typeof useModelConfig>["selectModel"],
  onDone: (newModel?: string) => void, setStatus: (status: Status) => void, isEn: boolean,
) {
  setStatus({ kind: "busy" });
  try {
    const res = await select({ provider, removeModels: [modelId] });
    if (res.ok) { onDone(res.current.model); setStatus({ kind: "ok", text: isEn ? `Model ${modelId} removed.` : `Model ${modelId} berhasil dihapus.` }); }
    else { setStatus({ kind: "error", text: isEn ? "Failed to remove model." : "Gagal menghapus model." }); }
  } catch (err) { setStatus({ kind: "error", text: err instanceof Error ? err.message : (isEn ? "Failed to remove model." : "Gagal menghapus model.") }); }
}

function SavedCustomModels({ models, onRemove }: {
  readonly models: readonly Model["providers"][number]["models"][number][];
  readonly onRemove: (id: string) => void;
}) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  if (models.length === 0) return null;
  return (
    <div className="mt-4 space-y-2">
      <span className="block text-xs font-medium tracking-wide text-foreground/80">{isEn ? "Saved custom models" : "Model kustom tersimpan"}</span>
      <div className="flex flex-wrap gap-2">
        {models.map((custom) => (
          <div key={custom.id} className="inline-flex items-center gap-2 rounded-xl border border-border/80 bg-muted/40 px-3 py-1.5 text-xs text-foreground">
            <span className="font-mono text-xs">{custom.id}</span>
            <span className="rounded-full bg-amber-500/10 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-600 dark:text-amber-400">{isEn ? "Custom" : "Kustom"}</span>
            <button type="button" title={isEn ? `Remove ${custom.id}` : `Hapus ${custom.id}`} aria-label={isEn ? `Remove ${custom.id}` : `Hapus ${custom.id}`}
              onClick={() => onRemove(custom.id)}
              className="ml-1 text-muted-foreground hover:text-destructive transition-colors outline-none focus-visible:ring-2 focus-visible:ring-destructive rounded">
              <Trash2 className="size-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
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
  if (provider?.id === "ollama") return <ModelIdField label={label} provider={provider} value={value} onChange={onChange} />;
  return <Select label={label} value={value} onChange={onChange}
    options={(provider?.models ?? []).map((item) => ({ value: item.id, label: item.badge ? `${item.name} · ${item.badge}` : item.name }))} />;
}

function derive(model: Model, choice: Choice) {
  const provider = model.providers.find((item) => item.id === choice.provider) ?? model.providers[0];
  const keyState: KeyState = provider?.requiresApiKey === false ? "not_required" : model.keys[choice.provider] ?? "missing";
  const typedKey = choice.apiKey.trim().length > 0;
  const { current } = model;
  return {
    provider,
    keyState,
    needsKey: keyState === "missing" && !typedKey,
    dirty: typedKey || choice.provider !== current.provider || choice.model !== current.model || choice.effort !== current.effort,
  };
}

function isSubscriptionProvider(provider: string) { return provider === "antigravity" || provider === "chatgpt"; }

function ProviderPicker({ model, selected, onPick, l }: { readonly model: Model; readonly selected: string; readonly onPick: (id: string) => void; readonly l: AccountLabels }) {
  const keyText = { environment: l.keyEnvironment, saved: l.keySaved, missing: l.keyMissing, not_required: null } as const;
  return (
    <div role="radiogroup" aria-label={l.provider} className="grid gap-2.5 sm:grid-cols-3">
      {model.providers.map((item) => {
        const state: KeyState = item.requiresApiKey === false ? "not_required" : model.keys[item.id] ?? "missing";
        const active = item.id === selected;
        return (
          <button key={item.id} type="button" role="radio" aria-checked={active} disabled={isSubscriptionProvider(item.id) && !item.models.length} onClick={() => onPick(item.id)}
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

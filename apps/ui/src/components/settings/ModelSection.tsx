"use client";

import * as React from "react";
import { AlertTriangle, Code2, Cpu, RefreshCw } from "lucide-react";
import { ModelIdField } from "@/components/auth/ModelIdField";
import { Button } from "@/components/ui/button";
import { accountApi } from "@/lib/auth/account-api";
import type { AccountLabels } from "@/lib/auth/account-labels";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useModelConfig } from "@/lib/chat/use-model-config";
import { BusyLabel, SettingsCard, StatusText, failureText, selectClass, useStatus } from "./settings-ui";
import { ModelConfigDialog } from "./ModelConfigDialog";
import { ModelKeyField } from "./ModelKeyField";
import { ModelOAuthModals } from "./ModelOAuthModals";
import { FamilyPicker, ManualModels, SavedCustomModels } from "./ModelSectionParts";
import {
  type AccountModel,
  type Choice,
  deriveModelState,
  executeModelRemove,
  saveModelSelection,
} from "./model-section-state";
import {
  type AuthOptionMode,
  type OAuthModalKind,
  type ProviderFamilyId,
  backendProviderFor,
  familyOfProvider,
  initialAuthModeFor,
} from "./provider-families";

type ModelSectionProps = { readonly model: AccountModel; readonly onSaved: () => void; readonly canManageKeys: boolean };

export function ModelSection(props: ModelSectionProps) {
  const { catalog, selectModel, syncModels, getModelConfig, saveModelConfig } = useModelConfig();
  const configured = catalog.providers.some((provider) => provider.id === catalog.current.provider && provider.enabled);
  const model: AccountModel = {
    ...props.model,
    configured: catalog.providers.length > 0 ? configured : props.model.configured,
    current: catalog.current ?? props.model.current,
    providers: catalog.providers.length > 0 ? catalog.providers : props.model.providers,
  };
  return (
    <ModelForm {...props} model={model} selectModel={selectModel} syncModels={syncModels}
      getModelConfig={getModelConfig} saveModelConfig={saveModelConfig} />
  );
}

function ModelActionButtons({ onSync, syncing, onOpenConfig }: {
  readonly onSync: () => void; readonly syncing: boolean; readonly onOpenConfig: () => void;
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" onClick={onSync} disabled={syncing}>
        <RefreshCw className={cn("size-3.5 mr-1.5", syncing && "animate-spin")} />
        {syncing ? "Menyinkronkan..." : "Sinkronkan Model"}
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={onOpenConfig}>
        <Code2 className="size-3.5 mr-1.5" />
        Konfigurasi JSON
      </Button>
    </div>
  );
}

function pickFamilyChoice(family: ProviderFamilyId, model: AccountModel, setChoice: React.Dispatch<React.SetStateAction<Choice>>, setManual: React.Dispatch<React.SetStateAction<string[]>>) {
  setManual([]);
  const authMode = initialAuthModeFor(family, model.current.provider, model.keys, model.keySources, model.oauth);
  const backend = backendProviderFor(family, authMode);
  const target = model.providers.find((p) => p.id === backend);
  const nextModel = backend === model.current.provider ? model.current.model : (target?.models[0]?.id ?? "");
  setChoice((prev) => ({ ...prev, family, authMode, model: nextModel, apiKey: "", baseUrl: "", detectedModels: undefined }));
}

function useModelActions(
  model: AccountModel, choice: Choice, setChoice: React.Dispatch<React.SetStateAction<Choice>>,
  manual: string[], setManual: React.Dispatch<React.SetStateAction<string[]>>,
  onSaved: () => void, selectModel: ReturnType<typeof useModelConfig>["selectModel"],
  syncModels: ReturnType<typeof useModelConfig>["syncModels"], l: AccountLabels,
) {
  const [syncing, setSyncing] = React.useState(false);
  const [detecting, setDetecting] = React.useState(false);
  const [status, setStatus] = useStatus();
  const state = deriveModelState(model, choice);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (state.needsAuth) return setStatus({ kind: "error", text: choice.authMode === "oauth" ? "Hubungkan akun OAuth terlebih dahulu." : l.apiKeyRequired });
    setStatus({ kind: "busy" });
    try {
      const resolvedModel = await saveModelSelection(choice, state, manual, selectModel, l);
      setManual([]);
      setChoice((c) => ({ ...c, model: resolvedModel, apiKey: "", baseUrl: "", detectedModels: undefined }));
      setStatus({ kind: "ok", text: l.modelSaved });
      onSaved();
    } catch (err) { setStatus({ kind: "error", text: err instanceof Error ? err.message : l.notConfigured }); }
  };

  const handleDetect = async () => {
    setDetecting(true); setStatus({ kind: "busy" });
    const keySource = choice.authMode === "environment" || choice.authMode === "saved" ? choice.authMode : undefined;
    const res = await accountApi.detectModels({
      provider: state.backendProvider,
      ...(choice.apiKey.trim() ? { apiKey: choice.apiKey.trim() } : {}),
      ...(keySource ? { keySource } : {}),
      ...(choice.baseUrl.trim() ? { baseUrl: choice.baseUrl.trim() } : {}),
    });
    setDetecting(false);
    if (!res.ok) return setStatus({ kind: "error", text: failureText(res, l) });
    setChoice((c) => ({ ...c, detectedModels: res.data.models, model: res.data.resolvedModel ?? res.data.models[0]?.id ?? c.model }));
    setStatus({ kind: "ok", text: `${res.data.models.length} model terdeteksi dari API.` });
  };

  const handleSync = async () => {
    setSyncing(true); setStatus({ kind: "busy" });
    try {
      const res = await syncModels(state.backendProvider);
      const ids = (res.catalog?.providers.find((p) => p.id === state.backendProvider)?.models ?? []).map((m) => m.id);
      if (ids.length > 0 && !ids.includes(choice.model)) setChoice((c) => ({ ...c, model: ids[0]! }));
      setStatus({ kind: "ok", text: res.message || "Model berhasil disinkronkan dari API." });
      onSaved();
    } catch (err) { setStatus({ kind: "error", text: err instanceof Error ? err.message : "Gagal menyinkronkan model." }); }
    finally { setSyncing(false); }
  };

  const removeCustom = (id: string) => executeModelRemove(
    state.backendProvider, id, selectModel,
    (m) => { if (m && choice.model === id) setChoice((c) => ({ ...c, model: m })); onSaved(); }, setStatus,
  );

  return { state, status, syncing, detecting, save, handleDetect, handleSync, removeCustom };
}

function ModelForm({ model, onSaved, canManageKeys, selectModel, syncModels, getModelConfig, saveModelConfig }: ModelSectionProps & {
  readonly selectModel: ReturnType<typeof useModelConfig>["selectModel"];
  readonly syncModels: ReturnType<typeof useModelConfig>["syncModels"];
  readonly getModelConfig: ReturnType<typeof useModelConfig>["getModelConfig"];
  readonly saveModelConfig: ReturnType<typeof useModelConfig>["saveModelConfig"];
}) {
  const { t } = useI18n();
  const [manual, setManual] = React.useState<string[]>([]);
  const [configOpen, setConfigOpen] = React.useState(false);
  const [oauthModal, setOAuthModal] = React.useState<OAuthModalKind | null>(null);
  const startFamily = familyOfProvider(model.current.provider);
  const [choice, setChoice] = React.useState<Choice>(() => ({
    family: startFamily,
    authMode: initialAuthModeFor(startFamily, model.current.provider, model.keys, model.keySources, model.oauth),
    model: model.current.model,
    effort: model.current.effort,
    apiKey: "",
    baseUrl: "",
  }));
  const l = t.account;
  const { state, status, syncing, detecting, save, handleDetect, handleSync, removeCustom } = useModelActions(
    model, choice, setChoice, manual, setManual, onSaved, selectModel, syncModels, l,
  );
  const onAuthModeChange = (authMode: AuthOptionMode) => {
    const nextBackend = backendProviderFor(choice.family, authMode);
    const nextProv = model.providers.find((p) => p.id === nextBackend);
    const clearSecrets = authMode === "environment" || authMode === "oauth" ? { apiKey: "", baseUrl: "" } : {};
    setChoice((c) => ({ ...c, authMode, model: nextProv?.models[0]?.id ?? "", detectedModels: undefined, ...clearSecrets }));
  };
  const canSave = (state.dirty || manual.some((id) => id.trim())) && status.kind !== "busy";

  return (
    <form onSubmit={save}>
      <SettingsCard id="model" icon={<Cpu />} title={l.modelTitle} description={l.modelDesc}
        footer={<><StatusText status={status} /><Button type="submit" size="sm" disabled={!canSave}><BusyLabel busy={status.kind === "busy"} idle={l.save} working={l.checkingKey} /></Button></>}>
        {!model.configured ? <Warning text={l.notConfigured} /> : null}
        <FamilyPicker model={model} selected={choice.family} onPick={(f) => pickFamilyChoice(f, model, setChoice, setManual)} l={l} />
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <ModelChoiceField label={l.model} emptyText={l.noModelsAvailable} provider={state.provider} models={state.models}
            value={choice.model} onChange={(val) => setChoice((c) => ({ ...c, model: val }))} />
          <Select label={l.effort} value={choice.effort} onChange={(val) => setChoice((c) => ({ ...c, effort: val }))}
            options={model.efforts.map((i) => ({ value: i.id, label: i.name }))} />
        </div>
        {choice.authMode !== "oauth" ? <ModelActionButtons onSync={handleSync} syncing={syncing} onOpenConfig={() => setConfigOpen(true)} /> : null}
        <SavedCustomModels models={state.models.filter((m) => m.isCustom)} onRemove={removeCustom} />
        {choice.authMode !== "oauth" ? <ManualModels values={manual} onChange={setManual} label={l.addModel} removeLabel={l.removeModel} /> : null}
        {canManageKeys ? (
          <ModelKeyField family={state.family} currentBackendProvider={model.current.provider} keyState={state.keyState}
            sourceInfo={state.sourceInfo} authMode={choice.authMode} apiKey={choice.apiKey} baseUrl={choice.baseUrl}
            endpoints={model.endpoints} oauth={model.oauth} providers={model.providers} detecting={detecting}
            onAuthModeChange={onAuthModeChange}
            onApiKeyChange={(apiKey) => setChoice((c) => ({ ...c, apiKey, authMode: apiKey.trim() ? "saved" : c.authMode }))}
            onBaseUrlChange={(baseUrl) => setChoice((c) => ({ ...c, baseUrl }))}
            onDetect={() => void handleDetect()} onOpenOAuth={(kind) => setOAuthModal(kind)} l={l} tAuth={t.auth} />
        ) : null}
      </SettingsCard>
      <ModelConfigDialog isOpen={configOpen} onClose={() => setConfigOpen(false)} onSaved={onSaved} getModelConfig={getModelConfig} saveModelConfig={saveModelConfig} />
      <ModelOAuthModals activeModal={oauthModal} onClose={() => { setOAuthModal(null); onSaved(); }} onConnected={() => onSaved()} />
    </form>
  );
}

function ModelChoiceField({ label, emptyText, provider, models, value, onChange }: {
  readonly label: string; readonly emptyText: string; readonly provider: AccountModel["providers"][number] | undefined;
  readonly models: readonly { readonly id: string; readonly name: string; readonly badge?: string }[];
  readonly value: string; readonly onChange: (value: string) => void;
}) {
  if (provider?.id === "ollama" && models.length > 0) return <ModelIdField label={label} provider={provider} value={value} onChange={onChange} />;
  if (models.length === 0) {
    return (
      <div className="space-y-1.5">
        <span className="block text-xs font-medium tracking-wide text-foreground/80">{label}</span>
        <div className="flex h-11 items-center rounded-xl border border-dashed border-border bg-muted/30 px-3 text-xs text-muted-foreground">{emptyText}</div>
      </div>
    );
  }
  return <Select label={label} value={value} onChange={onChange}
    options={models.map((item) => ({ value: item.id, label: item.badge ? `${item.name} · ${item.badge}` : item.name }))} />;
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

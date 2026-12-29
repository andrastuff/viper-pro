"use client";

import * as React from "react";
import { ChevronDown, Check, Clock, Cpu, Loader2, Sparkles, Zap, AlertCircle, Trash2 } from "lucide-react";
import { useModelConfig } from "@/lib/chat/use-model-config";
import type { ModelInfo, ProviderInfo } from "@/lib/viper/types";
import { usePanelFit } from "@/components/ui/menu";
import { cn } from "@/lib/utils";
import { formatResetIndicator } from "./rate-limit-format";
function ProviderIcon({ provider }: { readonly provider: string }) {
  if (provider === "gemini") return <Zap className="size-3.5 text-amber-500 fill-amber-500/20" />;
  if (provider === "anthropic") return <Sparkles className="size-3.5 text-[var(--brand-viper)] fill-[var(--brand-viper)]/20" />;
  return <Cpu className="size-3.5 text-blue-500" />;
}

function providerLabel(provider: ProviderInfo | undefined, id: string) { return provider?.name ?? id; }
function useOutsideClick(ref: React.RefObject<HTMLDivElement | null>, open: boolean, onClose: () => void) {
  React.useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    if (open) document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [open, onClose, ref]);
}
function useLiveNow(active: boolean) {
  const [nowMs, setNowMs] = React.useState(0);
  React.useEffect(() => {
    if (!active) return;
    const initial = window.setTimeout(() => setNowMs(Date.now()), 0);
    const id = window.setInterval(() => setNowMs(Date.now()), 15_000);
    return () => { window.clearTimeout(initial); window.clearInterval(id); };
  }, [active]);
  return { nowMs, refreshNow: () => setNowMs(Date.now()) };
}

function usePickerActions(selectModel: ReturnType<typeof useModelConfig>["selectModel"], setOpen: (value: boolean) => void) {
  const [saving, setSaving] = React.useState(false);
  const choose = async (provider: string, model: string) => {
    setSaving(true);
    try { if ((await selectModel({ provider, model })).ok) setOpen(false); }
    catch { /* The hook exposes the failure to the panel. */ }
    finally { setSaving(false); }
  };
  const removeCustom = async (provider: string, modelId: string) => {
    setSaving(true);
    try { await selectModel({ provider, removeModels: [modelId] }); }
    catch { /* The hook exposes the failure to the panel. */ }
    finally { setSaving(false); }
  };
  return { saving, choose, removeCustom };
}

function PickerTrigger({ disabled, loading, open, onToggle, name, provider, reset }: {
  readonly disabled: boolean; readonly loading: boolean; readonly open: boolean; readonly onToggle: () => void;
  readonly name: string; readonly provider: string; readonly reset: ReturnType<typeof formatResetIndicator>;
}) {
  const limited = reset?.tone === "limit";
  return <button type="button" disabled={disabled} onClick={onToggle} aria-expanded={open} aria-haspopup="true" aria-busy={loading} aria-label={name} title={`${provider} · ${name}${reset ? ` (${reset.title})` : ""}`}
    className={cn("flex h-8 items-center gap-1 rounded-[10px] border border-border bg-muted/50 px-2 text-xs font-medium text-foreground transition outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-75",
      limited && "border-amber-500/60 bg-amber-500/5", open && "border-ring ring-1 ring-ring")}>
    {loading ? <Loader2 aria-hidden className="size-3 shrink-0 motion-safe:animate-spin text-muted-foreground" /> : <Cpu aria-hidden className="size-4 @[214px]/controls:hidden" />}
    <span className="hidden max-w-[clamp(2.25rem,100cqw-156px,148px)] truncate @[214px]/controls:block @xs/controls:max-w-[clamp(6rem,100cqw-190px,148px)]">{name}</span><ChevronDown aria-hidden className="hidden size-3.5 text-muted-foreground @xs/controls:block" />
  </button>;
}

function formatFallbackModelName(id: string): string {
  return id
    .replace(/(\d+)-(\d+)$/, "$1.$2")
    .split("-")
    .filter(Boolean)
    .map((part) => (part.toLowerCase() === "gpt" ? "GPT" : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(" ");
}

function pickQuotaOrLimit<T>(fromModel: T | undefined, fromProvider: T | undefined): T | undefined { return fromModel ?? fromProvider; }

function displayModelName(model: { name: string } | undefined, currentModel: string, loading: boolean, emptyCatalog: boolean): string {
  return loading && emptyCatalog && !currentModel ? "Memuat model…" : (model?.name ?? formatFallbackModelName(currentModel));
}

function selectedModel(catalog: ReturnType<typeof useModelConfig>["catalog"], loading: boolean) {
  const provider = catalog.providers.find((p) => p.id === catalog.current.provider);
  const model = provider?.models.find((m) => m.id === catalog.current.model);
  return { limit: pickQuotaOrLimit(model?.rateLimit, provider?.rateLimit), quota: pickQuotaOrLimit(model?.quota, provider?.quota),
    name: displayModelName(model, catalog.current.model, loading, catalog.providers.length === 0),
    providerName: providerLabel(provider, catalog.current.provider || "model") };
}

function useSelectedModel(catalog: ReturnType<typeof useModelConfig>["catalog"], loading: boolean, open: boolean) {
  const { limit, quota, name, providerName } = selectedModel(catalog, loading);
  const { nowMs, refreshNow } = useLiveNow(open || Boolean(limit || quota));
  return { nowMs, refreshNow, reset: nowMs ? formatResetIndicator(limit, nowMs, quota) : null, name, providerName };
}

export function ModelPicker({ disabled }: { readonly disabled?: boolean }) {
  const { catalog, loading, selectModel, error } = useModelConfig();
  const [open, setOpen] = React.useState(false);
  const { saving, choose, removeCustom } = usePickerActions(selectModel, setOpen);
  const containerRef = React.useRef<HTMLDivElement>(null);
  usePanelFit(containerRef, open, "top");
  useOutsideClick(containerRef, open, () => setOpen(false));
  const { nowMs, refreshNow, reset, name, providerName } = useSelectedModel(catalog, Boolean(loading), open);

  return (
    <div ref={containerRef} className="relative inline-block text-left"
      onKeyDown={e => { if (open && e.key === "Escape") { e.stopPropagation(); setOpen(false); e.currentTarget.querySelector("button")?.focus(); } }}>
      <PickerTrigger disabled={Boolean(disabled || saving)} loading={Boolean(loading)} open={open} name={name} provider={providerName} reset={reset}
        onToggle={() => { if (!open) { refreshNow(); window.dispatchEvent(new Event("viper:model-changed")); } setOpen(!open); }} />

      {open ? (
        <DropdownPanel
          catalog={catalog}
          loading={Boolean(loading)}
          error={error}
          disabled={saving || Boolean(disabled)}
          nowMs={nowMs}
          onSelect={(prov, mod) => void choose(prov, mod)}
          onRemove={(prov, mod) => void removeCustom(prov, mod)}
        />
      ) : null}
    </div>
  );
}

function DropdownPanel({
  catalog,
  loading,
  error,
  disabled,
  nowMs,
  onSelect,
  onRemove,
}: {
  readonly catalog: ReturnType<typeof useModelConfig>["catalog"];
  readonly loading: boolean;
  readonly error: string | null;
  readonly disabled: boolean;
  readonly nowMs: number;
  readonly onSelect: (provider: string, model: string) => void;
  readonly onRemove: (provider: string, model: string) => void;
}) {
  const activeProviders = catalog.providers.filter((provider) => provider.enabled); // hanya provider aktif
  return (
    <div data-menu-panel className="absolute bottom-full left-0 mb-2 w-80 max-w-[calc(100vw-2rem)] max-h-96 overflow-y-auto rounded-2xl border border-border bg-popover p-2 shadow-lg z-50">
      <div className="flex items-center justify-between gap-2 border-b border-border/60 px-3 py-2">
        <h3 className="text-xs font-semibold text-foreground">Model & Provider</h3>
        {loading ? <span className="flex items-center gap-1 text-[11px] text-muted-foreground"><Loader2 className="size-3 animate-spin" />Memuat…</span> : null}
      </div>
      {error ? <p role="alert" className="mx-2 mt-2 rounded-lg border border-border bg-muted/70 px-2.5 py-1.5 text-xs text-foreground">{error}</p> : null}

      {!loading && activeProviders.length === 0 ? (
        <p className="px-3 py-3 text-[11px] text-muted-foreground">API key tidak tersedia. Hubungkan provider di Pengaturan.</p>
      ) : null}
      <div className="divide-y divide-border/40 py-1">
        {activeProviders.map((provider) => (
          <ProviderSection
            key={provider.id}
            provider={provider}
            activeProvider={catalog.current.provider}
            activeModel={catalog.current.model}
            disabled={disabled}
            nowMs={nowMs}
            onSelect={onSelect}
            onRemove={onRemove}
          />
        ))}
      </div>
    </div>
  );
}

function StatusPill({ status, compact = false }: { readonly status: ReturnType<typeof formatResetIndicator>; readonly compact?: boolean }) {
  if (!status) return null;
  return (
    <span
      title={status.title}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 font-medium",
        compact ? "gap-0.5 rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold" : "rounded px-1.5 py-0.5 text-[10px]",
        status.tone === "limit"
          ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
          : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
      )}
    >
      <Clock className="size-2.5" />
      {status.badge}
    </span>
  );
}

function ProviderSection({
  provider,
  activeProvider,
  activeModel,
  disabled,
  nowMs,
  onSelect,
  onRemove,
}: {
  readonly provider: ProviderInfo;
  readonly activeProvider: string;
  readonly activeModel: string;
  readonly disabled: boolean;
  readonly nowMs: number;
  readonly onSelect: (provider: string, model: string) => void;
  readonly onRemove: (provider: string, model: string) => void;
}) {
  const status = formatResetIndicator(provider.rateLimit, nowMs, provider.quota);
  return (
    <div className={cn("py-2", !provider.enabled && "opacity-60")}>
      <div className="flex items-center justify-between gap-2 px-2.5 pb-1">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground min-w-0">
          <ProviderIcon provider={provider.id} />
          <span className="truncate">{provider.name}</span>
        </div>
        {!provider.enabled ? (
          <span title={provider.disabledReason} className="flex shrink-0 items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            <AlertCircle className="size-2.5" />
            Tidak tersedia
          </span>
        ) : <StatusPill status={status} />}
      </div>

      {provider.enabled ? (
        <ul className="space-y-0.5">
          {provider.models.map((model) => (
            <ModelItem
              key={model.id}
              model={model}
              selected={provider.id === activeProvider && model.id === activeModel}
              disabled={disabled || !provider.enabled}
              nowMs={nowMs}
              onSelect={() => onSelect(provider.id, model.id)}
              onRemove={() => onRemove(provider.id, model.id)}
            />
          ))}
        </ul>
      ) : (
        <p className="px-2.5 py-1 text-[11px] text-muted-foreground">
          {provider.disabledReason || "API key tidak tersedia."}
        </p>
      )}
    </div>
  );
}

function ModelItem({
  model,
  selected,
  disabled,
  nowMs,
  onSelect,
  onRemove,
}: {
  readonly model: ModelInfo;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly nowMs: number;
  readonly onSelect: () => void;
  readonly onRemove?: () => void;
}) {
  const status = formatResetIndicator(model.rateLimit, nowMs, model.quota);
  return (
    <li className="group relative flex items-center">
      <button
        type="button"
        disabled={disabled}
        onClick={onSelect}
        className={cn(
          "flex w-full items-start justify-between rounded-xl p-2 text-left transition outline-none hover:bg-accent/70",
          selected && "bg-accent/90 text-foreground font-medium",
        )}
      >
        <div className="min-w-0 flex-1 space-y-0.5 pr-6">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-xs truncate">{model.name}</span>
            <ModelBadge model={model} />
            <StatusPill status={status} compact />
          </div>
          <p className="text-[10.5px] text-muted-foreground line-clamp-1">{model.description}</p>
        </div>
        {selected ? <Check className="size-3.5 shrink-0 text-[var(--brand-viper)] mt-1" /> : null}
      </button>
      {model.isCustom && onRemove ? (
        <button type="button" onClick={(e) => { e.stopPropagation(); onRemove(); }}
          title={`Hapus model ${model.name}`} aria-label={`Hapus model ${model.name}`}
          className="absolute right-2 opacity-0 group-hover:opacity-100 p-1 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-opacity">
          <Trash2 className="size-3.5" />
        </button>
      ) : null}
    </li>
  );
}

function ModelBadge({ model }: { readonly model: ModelInfo }) {
  if (!model.badge) return null;
  return <span className={cn("rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold shrink-0",
    model.isCustom ? "bg-amber-500/10 text-amber-600 dark:text-amber-400" : "bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]")}>{model.badge}</span>;
}

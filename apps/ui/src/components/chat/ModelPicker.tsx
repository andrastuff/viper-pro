"use client";

import * as React from "react";
import { Check, Clock, Cpu, Sparkles, Zap, AlertCircle, Trash2 } from "lucide-react";
import { AntigravityLogo } from "@/components/plugins/BrandIcons";
import { useModelConfig } from "@/lib/chat/use-model-config";
import type { ModelInfo, ProviderInfo } from "@/lib/viper/types";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { updatePrefs, usePrefs, type Effort } from "@/lib/prefs";
import { formatResetIndicator } from "./rate-limit-format";

interface ModelTheme {
  readonly rowSelected: string;
  readonly check: string;
  readonly badge: string;
}

function modelTheme(providerId: string, modelId?: string): ModelTheme {
  const id = (modelId ?? "").toLowerCase();
  if (providerId === "anthropic" || id.includes("claude")) {
    return {
      rowSelected: "bg-[#D97757]/10 text-foreground font-medium ring-1 ring-[#D97757]/30",
      check: "text-[#D97757]",
      badge: "bg-[#D97757]/12 text-[#C25E3E] dark:text-[#E89275]",
    };
  }
  if (providerId === "openai" || providerId === "chatgpt" || id.includes("gpt") || id.startsWith("o1") || id.startsWith("o3") || id.startsWith("o4")) {
    return {
      rowSelected: "bg-emerald-500/10 text-foreground font-medium ring-1 ring-emerald-500/25",
      check: "text-emerald-600 dark:text-emerald-400",
      badge: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
    };
  }
  if (providerId === "gemini" || id.includes("gemini")) {
    return {
      rowSelected: "bg-blue-500/10 text-foreground font-medium ring-1 ring-blue-500/25",
      check: "text-blue-600 dark:text-blue-400",
      badge: "bg-blue-500/10 text-blue-600 dark:text-blue-400",
    };
  }
  if (providerId === "antigravity") {
    return {
      rowSelected: "bg-indigo-500/10 text-foreground font-medium ring-1 ring-indigo-500/25",
      check: "text-indigo-600 dark:text-indigo-400",
      badge: "bg-indigo-500/10 text-indigo-600 dark:text-indigo-400",
    };
  }
  return {
    rowSelected: "bg-[var(--brand-viper)]/10 text-foreground font-medium ring-1 ring-[var(--brand-viper)]/25",
    check: "text-[var(--brand-viper)]",
    badge: "bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]",
  };
}

function ProviderIcon({ provider }: { readonly provider: string }) {
  if (provider === "gemini") return <Zap className="size-3.5 text-blue-500 fill-blue-500/20" />;
  if (provider === "anthropic") return <Sparkles className="size-3.5 text-[#D97757] fill-[#D97757]/20" />;
  if (provider === "antigravity") return <AntigravityLogo className="size-3.5 rounded-xs object-contain" />;
  if (provider === "openai" || provider === "chatgpt") return <Cpu className="size-3.5 text-emerald-500" />;
  return <Cpu className="size-3.5 text-[var(--brand-viper)]" />;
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
  const changeEffort = (level: Effort) => {
    updatePrefs({ effort: level });
    void selectModel({ effort: level }).catch(() => undefined);
  };
  return { saving, choose, removeCustom, changeEffort };
}

function PickerTrigger({ disabled, open, onToggle, name, provider, reset }: {
  readonly disabled: boolean; readonly open: boolean; readonly onToggle: () => void;
  readonly name: string; readonly provider: string; readonly reset: ReturnType<typeof formatResetIndicator>;
}) {
  const limited = reset?.tone === "limit";
  return <button type="button" disabled={disabled} onClick={onToggle} aria-expanded={open} aria-haspopup="true"
    className={cn("flex h-8 items-center gap-1.5 rounded-full border border-border/80 bg-background/80 px-2.5 text-xs font-medium text-foreground transition outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
      limited && "border-amber-500/60 bg-amber-500/5", open && "border-ring ring-1 ring-ring")}>
    <span className="max-w-[130px] truncate" title={`${provider} · ${name}${reset ? ` (${reset.title})` : ""}`}>{name}</span>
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

function selectedModel(catalog: ReturnType<typeof useModelConfig>["catalog"]) {
  const provider = catalog.providers.find((p) => p.id === catalog.current.provider);
  const model = provider?.models.find((m) => m.id === catalog.current.model);
  return { limit: model?.rateLimit ?? provider?.rateLimit, quota: model?.quota ?? provider?.quota,
    name: model?.name ?? formatFallbackModelName(catalog.current.model),
    providerName: providerLabel(provider, catalog.current.provider) };
}

function useSelectedModel(catalog: ReturnType<typeof useModelConfig>["catalog"], open: boolean) {
  const { limit, quota, name, providerName } = selectedModel(catalog);
  const { nowMs, refreshNow } = useLiveNow(open || Boolean(limit || quota));
  return { nowMs, refreshNow, reset: nowMs ? formatResetIndicator(limit, nowMs, quota) : null, name, providerName };
}

export function ModelPicker({ disabled }: { readonly disabled?: boolean }) {
  const { catalog, selectModel, error } = useModelConfig();
  const [open, setOpen] = React.useState(false);
  const { saving, choose, removeCustom, changeEffort } = usePickerActions(selectModel, setOpen);
  const { effort } = usePrefs();
  const containerRef = React.useRef<HTMLDivElement>(null);
  useOutsideClick(containerRef, open, () => setOpen(false));

  const { nowMs, refreshNow, reset, name, providerName } = useSelectedModel(catalog, open);

  return (
    <div ref={containerRef} className="relative inline-block text-left">
      <PickerTrigger disabled={Boolean(disabled || saving)} open={open} name={name} provider={providerName} reset={reset}
        onToggle={() => { if (!open) { refreshNow(); window.dispatchEvent(new Event("viper:model-changed")); } setOpen(!open); }} />

      {open ? (
        <DropdownPanel
          catalog={catalog}
          effort={effort}
          error={error}
          disabled={saving || Boolean(disabled)}
          nowMs={nowMs}
          onSelect={(prov, mod) => void choose(prov, mod)}
          onRemove={(prov, mod) => void removeCustom(prov, mod)}
          onEffort={changeEffort}
        />
      ) : null}
    </div>
  );
}

const EFFORT_OPTIONS: readonly { readonly id: Effort; readonly label: string }[] = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
];

function DropdownPanel({
  catalog,
  effort,
  error,
  disabled,
  nowMs,
  onSelect,
  onRemove,
  onEffort,
}: {
  readonly catalog: ReturnType<typeof useModelConfig>["catalog"];
  readonly effort: Effort;
  readonly error: string | null;
  readonly disabled: boolean;
  readonly nowMs: number;
  readonly onSelect: (provider: string, model: string) => void;
  readonly onRemove: (provider: string, model: string) => void;
  readonly onEffort: (level: Effort) => void;
}) {
  const theme = modelTheme(catalog.current.provider, catalog.current.model);
  return (
    <div className="absolute bottom-full left-0 mb-2 w-[360px] max-w-[calc(100vw-2rem)] overflow-hidden rounded-2xl border border-border/80 bg-card/95 shadow-2xl backdrop-blur-xl z-50">
      <div className="border-b border-border/60 bg-muted/20 px-3.5 py-2.5">
        <h3 className="text-xs font-semibold tracking-tight text-foreground">Model & Provider</h3>
        {error ? <p role="alert" className="mt-1 text-xs text-destructive">{error}</p> : null}
      </div>

      <div className="max-h-96 overflow-y-auto divide-y divide-border/40 p-1.5">
        {catalog.providers.filter((provider) => provider.enabled || provider.id === catalog.current.provider).map((provider) => (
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

      <div className="flex items-center justify-between gap-2 border-t border-border/60 bg-muted/20 px-3.5 py-2">
        <span className="text-[11px] font-medium text-muted-foreground">Thinking Effort</span>
        <div role="group" aria-label="Thinking Effort" className="inline-flex rounded-lg border border-border/70 bg-background/70 p-0.5">
          {EFFORT_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={disabled}
              aria-pressed={effort === opt.id}
              onClick={() => onEffort(opt.id)}
              className={cn(
                "rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors outline-none",
                effort === opt.id ? theme.rowSelected : "text-muted-foreground hover:text-foreground",
              )}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function StatusPill({ status, compact = false }: { readonly status: ReturnType<typeof formatResetIndicator>; readonly compact?: boolean }) {
  if (!status) return null;
  const isWarn = status.tone === "limit" || status.tone === "warn";
  return (
    <span
      title={status.title}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full font-medium ring-1",
        compact ? "px-1.5 py-0.5 text-[10px]" : "px-2 py-0.5 text-[10.5px]",
        isWarn
          ? "bg-amber-500/12 text-amber-700 ring-amber-500/25 dark:text-amber-300"
          : "bg-emerald-500/10 text-emerald-700 ring-emerald-500/20 dark:text-emerald-400",
      )}
    >
      <Clock className="size-2.5 shrink-0" />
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
  const { locale } = useI18n();
  const isEn = locale === "en";
  const allModelsLimited = provider.models.length > 0 && provider.models.every((m) => Boolean(m.rateLimit?.limited));
  const effectiveLimit = allModelsLimited || provider.models.length === 0 ? provider.rateLimit : undefined;
  const status = formatResetIndicator(effectiveLimit, nowMs, provider.quota);
  return (
    <div className={cn("py-2 first:pt-1 last:pb-1", !provider.enabled && "opacity-60")}>
      <div className="flex items-center justify-between gap-2 px-2 pb-1.5">
        <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-muted-foreground min-w-0">
          <ProviderIcon provider={provider.id} />
          <span className="truncate">{provider.name}</span>
        </div>
        {!provider.enabled ? (
          <span title={provider.disabledReason} className="flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
            <AlertCircle className="size-2.5" />
            {isEn ? "Unavailable" : "Tidak tersedia"}
          </span>
        ) : <StatusPill status={status} />}
      </div>

      <ul className="space-y-0.5">
        {provider.models.map((model) => (
          <ModelItem
            key={model.id}
            providerId={provider.id}
            model={model}
            selected={provider.id === activeProvider && model.id === activeModel}
            disabled={disabled || !provider.enabled}
            nowMs={nowMs}
            onSelect={() => onSelect(provider.id, model.id)}
            onRemove={() => onRemove(provider.id, model.id)}
          />
        ))}
      </ul>
    </div>
  );
}

function ModelItem({
  providerId,
  model,
  selected,
  disabled,
  nowMs,
  onSelect,
  onRemove,
}: {
  readonly providerId: string;
  readonly model: ModelInfo;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly nowMs: number;
  readonly onSelect: () => void;
  readonly onRemove?: () => void;
}) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const status = formatResetIndicator(model.rateLimit, nowMs, model.quota);
  const theme = modelTheme(providerId, model.id);
  const hasRemove = Boolean(model.isCustom && onRemove);
  return (
    <li className="group relative flex items-center">
      <button
        type="button"
        disabled={disabled}
        onClick={onSelect}
        className={cn(
          "flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left transition-colors outline-none hover:bg-muted/60",
          selected && theme.rowSelected,
          hasRemove && "pr-8",
        )}
      >
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs truncate">{model.name}</span>
            <ModelBadge model={model} theme={theme} />
          </div>
          {model.description ? (
            <p className="text-[10.5px] text-muted-foreground line-clamp-1">{model.description}</p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <StatusPill status={status} compact />
          {selected ? <Check className={cn("size-3.5 shrink-0", theme.check)} /> : null}
        </div>
      </button>
      {model.isCustom && onRemove ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          title={isEn ? `Remove model ${model.name}` : `Hapus model ${model.name}`}
          aria-label={isEn ? `Remove model ${model.name}` : `Hapus model ${model.name}`}
          className="absolute right-2 opacity-0 group-hover:opacity-100 p-1 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-opacity"
        >
          <Trash2 className="size-3.5" />
        </button>
      ) : null}
    </li>
  );
}

function ModelBadge({ model, theme }: { readonly model: ModelInfo; readonly theme: ModelTheme }) {
  if (!model.badge) return null;
  return <span className={cn("rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold shrink-0",
    model.isCustom ? "bg-amber-500/10 text-amber-600 dark:text-amber-400" : theme.badge)}>{model.badge}</span>;
}

"use client";

import * as React from "react";
import { Check, Cpu, Sparkles, Zap, AlertCircle, Trash2 } from "lucide-react";
import { useModelConfig } from "@/lib/chat/use-model-config";
import type { ModelInfo, ProviderInfo } from "@/lib/viper/types";
import { cn } from "@/lib/utils";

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

export function ModelPicker({ disabled }: { readonly disabled?: boolean }) {
  const { catalog, selectModel, error } = useModelConfig();
  const [open, setOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);
  useOutsideClick(containerRef, open, () => setOpen(false));

  const activeProvider = catalog.providers.find((p) => p.id === catalog.current.provider);
  const activeModel = activeProvider?.models.find((m) => m.id === catalog.current.model);
  const displayModelName = activeModel?.name ?? catalog.current.model;
  const providerName = providerLabel(activeProvider, catalog.current.provider);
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

  return (
    <div ref={containerRef} className="relative inline-block text-left">
      <button
        type="button"
        disabled={disabled || saving}
        onClick={() => {
          if (!open) window.dispatchEvent(new Event("viper:model-changed"));
          setOpen(!open);
        }}
        aria-expanded={open}
        aria-haspopup="true"
        className={cn(
          "flex h-8 items-center gap-1.5 rounded-full border border-border/80 bg-background/80 px-2.5 text-xs font-medium text-foreground transition outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
          open && "border-ring ring-1 ring-ring",
        )}
      >
        <span className="max-w-[130px] truncate" title={`${providerName} · ${displayModelName}`}>
          {displayModelName}
        </span>
      </button>

      {open ? (
        <DropdownPanel
          catalog={catalog}
          error={error}
          disabled={saving || Boolean(disabled)}
          onSelect={(prov, mod) => void choose(prov, mod)}
          onRemove={(prov, mod) => void removeCustom(prov, mod)}
        />
      ) : null}
    </div>
  );
}

function DropdownPanel({
  catalog,
  error,
  disabled,
  onSelect,
  onRemove,
}: {
  readonly catalog: ReturnType<typeof useModelConfig>["catalog"];
  readonly error: string | null;
  readonly disabled: boolean;
  readonly onSelect: (provider: string, model: string) => void;
  readonly onRemove: (provider: string, model: string) => void;
}) {
  return (
    <div className="absolute bottom-full left-0 mb-2 w-80 max-h-96 overflow-y-auto rounded-2xl border border-border bg-card p-2 shadow-2xl backdrop-blur-xl z-50">
      <div className="border-b border-border/60 px-3 py-2">
        <h3 className="text-xs font-semibold text-foreground">Model & Provider</h3>
        {error ? <p role="alert" className="mt-1 text-xs text-destructive">{error}</p> : null}
      </div>

      <div className="divide-y divide-border/40 py-1">
        {catalog.providers.filter((provider) => provider.enabled || provider.id === catalog.current.provider).map((provider) => (
          <ProviderSection
            key={provider.id}
            provider={provider}
            activeProvider={catalog.current.provider}
            activeModel={catalog.current.model}
            disabled={disabled}
            onSelect={onSelect}
            onRemove={onRemove}
          />
        ))}
      </div>
    </div>
  );
}

function ProviderSection({
  provider,
  activeProvider,
  activeModel,
  disabled,
  onSelect,
  onRemove,
}: {
  readonly provider: ProviderInfo;
  readonly activeProvider: string;
  readonly activeModel: string;
  readonly disabled: boolean;
  readonly onSelect: (provider: string, model: string) => void;
  readonly onRemove: (provider: string, model: string) => void;
}) {
  return (
    <div className={cn("py-2", !provider.enabled && "opacity-60")}>
      <div className="flex items-center justify-between px-2.5 pb-1">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
          <ProviderIcon provider={provider.id} />
          <span>{provider.name}</span>
        </div>
        {!provider.enabled ? (
          <span title={provider.disabledReason} className="flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
            <AlertCircle className="size-2.5" />
            Tidak tersedia
          </span>
        ) : null}
      </div>

      <ul className="space-y-0.5">
        {provider.models.map((model) => (
          <ModelItem
            key={model.id}
            model={model}
            selected={provider.id === activeProvider && model.id === activeModel}
            disabled={disabled || !provider.enabled}
            onSelect={() => onSelect(provider.id, model.id)}
            onRemove={() => onRemove(provider.id, model.id)}
          />
        ))}
      </ul>
    </div>
  );
}

function ModelItem({
  model,
  selected,
  disabled,
  onSelect,
  onRemove,
}: {
  readonly model: ModelInfo;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly onSelect: () => void;
  readonly onRemove?: () => void;
}) {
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
          <div className="flex items-center gap-1.5">
            <span className="text-xs truncate">{model.name}</span>
            {model.badge ? (
              <span className={cn(
                "rounded-full px-1.5 py-0.5 text-[9.5px] font-semibold shrink-0",
                model.isCustom ? "bg-amber-500/10 text-amber-600 dark:text-amber-400" : "bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]",
              )}>
                {model.badge}
              </span>
            ) : null}
          </div>
          <p className="text-[10.5px] text-muted-foreground line-clamp-1">{model.description}</p>
        </div>
        {selected ? <Check className="size-3.5 shrink-0 text-[var(--brand-viper)] mt-1" /> : null}
      </button>
      {model.isCustom && onRemove ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          title={`Hapus model ${model.name}`}
          aria-label={`Hapus model ${model.name}`}
          className="absolute right-2 opacity-0 group-hover:opacity-100 p-1 rounded-md text-muted-foreground hover:text-destructive hover:bg-destructive/10 transition-opacity"
        >
          <Trash2 className="size-3.5" />
        </button>
      ) : null}
    </li>
  );
}

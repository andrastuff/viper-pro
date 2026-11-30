"use client";

import * as React from "react";
import { AlertCircle, Check, Clock, Cpu, Sparkles, Zap } from "lucide-react";
import { useModelConfig } from "@/lib/chat/use-model-config";
import type { ProviderInfo } from "@/lib/viper/types";
import { cn } from "@/lib/utils";
import { formatResetIndicator, type ResetIndicator } from "./rate-limit-format";

function ProviderIcon({ provider }: { readonly provider: string }) {
  if (provider === "gemini") return <Zap className="size-4 text-amber-500 fill-amber-500/20" />;
  if (provider === "anthropic") return <Sparkles className="size-4 text-[var(--brand-viper)] fill-[var(--brand-viper)]/20" />;
  return <Cpu className="size-4 text-blue-500" />;
}

export function ModelSettings() {
  const { catalog, selectModel, loading } = useModelConfig();
  const [now] = React.useState(() => Date.now());

  if (loading) {
    return <p className="p-4 text-xs text-muted-foreground">Memuat konfigurasi model…</p>;
  }

  return (
    <div className="space-y-4">
      <div className="border-b border-border pb-2.5">
        <h3 className="text-sm font-semibold text-foreground">Pengaturan AI Model & Provider</h3>
        <p className="text-xs text-muted-foreground">
          Pilih provider model yang aktif untuk pemrosesan agen Viper Pro
        </p>
      </div>

      <div className="space-y-3">
        {catalog.providers.map((provider) => (
          <ProviderCard
            key={provider.id}
            provider={provider}
            activeProvider={catalog.current.provider}
            activeModel={catalog.current.model}
            now={now}
            onSelect={(mod) => void selectModel({ provider: provider.id, model: mod })}
          />
        ))}
      </div>

      <div className="rounded-xl border border-border/60 bg-muted/30 p-3 text-xs text-muted-foreground">
        <p className="font-medium text-foreground">Konfigurasi API Key</p>
        <p className="mt-0.5 text-[11.5px]">
          API key untuk Anthropic, Gemini, dan OpenAI dikelola langsung melalui file konfigurasi lingkungan{" "}
          <code className="rounded bg-muted px-1 font-mono text-[11px]">viper-pro/.env</code>.
        </p>
      </div>
    </div>
  );
}

function ModelsGrid({
  provider,
  isCurrentProvider,
  activeModel,
  now,
  onSelect,
}: {
  readonly provider: ProviderInfo;
  readonly isCurrentProvider: boolean;
  readonly activeModel: string;
  readonly now: number;
  readonly onSelect: (modelId: string) => void;
}) {
  return (
    <div className="grid gap-1.5 pt-1 sm:grid-cols-3">
      {provider.models.map((model) => (
        <button
          key={model.id}
          type="button"
          onClick={() => onSelect(model.id)}
          className={cn(
            "flex flex-col items-start gap-1 rounded-lg border p-2 text-left transition outline-none hover:bg-accent/80",
            isCurrentProvider && model.id === activeModel
              ? "border-[var(--brand-viper)] bg-background font-medium shadow-xs"
              : "border-border/60 bg-background/50",
          )}
        >
          <div className="flex w-full items-center justify-between">
            <span className="text-[11.5px] truncate">{model.name}</span>
            {isCurrentProvider && model.id === activeModel ? (
              <Check className="size-3 text-[var(--brand-viper)]" />
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {model.badge ? (
              <span className={cn(
                "rounded px-1 py-0.5 text-[9px] font-semibold",
                model.isCustom ? "bg-amber-500/10 text-amber-600 dark:text-amber-400" : "bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]",
              )}>
                {model.badge}
              </span>
            ) : null}
            {(() => {
              const reset = formatResetIndicator(model.rateLimit, now, model.quota);
              return reset ? (
                <span title={reset.title} className={cn(
                  "inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[9px] font-semibold",
                  reset.tone === "limit" ? "bg-amber-500/15 text-amber-700 dark:text-amber-300" : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
                )}>
                  <Clock className="size-2.5" />
                  {reset.badge}
                </span>
              ) : null;
            })()}
          </div>
        </button>
      ))}
    </div>
  );
}

function ProviderCard({
  provider,
  activeProvider,
  activeModel,
  now,
  onSelect,
}: {
  readonly provider: ProviderInfo;
  readonly activeProvider: string;
  readonly activeModel: string;
  readonly now: number;
  readonly onSelect: (modelId: string) => void;
}) {
  const isCurrentProvider = provider.id === activeProvider;
  const reset = formatResetIndicator(provider.rateLimit, now, provider.quota);

  return (
    <div
      className={cn(
        "rounded-xl border p-3 transition",
        isCurrentProvider ? "border-[var(--brand-viper)]/50 bg-[var(--brand-viper)]/5" : "border-border bg-card",
        !provider.enabled && "opacity-55",
      )}
    >
      <div className="flex items-center justify-between pb-2">
        <div className="flex items-center gap-2">
          <ProviderIcon provider={provider.id} />
          <span className="text-xs font-semibold text-foreground">{provider.name}</span>
        </div>
        <StatusBadge enabled={provider.enabled} active={isCurrentProvider} reset={reset} />
      </div>

      {provider.enabled ? (
        <ModelsGrid
          provider={provider}
          isCurrentProvider={isCurrentProvider}
          activeModel={activeModel}
          now={now}
          onSelect={onSelect}
        />
      ) : (
        <p className="flex items-center gap-1.5 pt-1 text-[11px] text-muted-foreground">
          <AlertCircle className="size-3 text-amber-500" />
          <span>{provider.disabledReason ?? "API key belum dikonfigurasi"}</span>
        </p>
      )}
    </div>
  );
}

function StatusBadge({ enabled, active, reset }: { readonly enabled: boolean; readonly active: boolean; readonly reset: ResetIndicator | null }) {
  if (!enabled) {
    return <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">Tidak aktif</span>;
  }
  if (reset) {
    return (
      <span title={reset.title} className={cn(
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium",
        reset.tone === "limit" ? "bg-amber-500/15 text-amber-700 dark:text-amber-300" : "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
      )}>
        <Clock className="size-2.5" />
        {reset.badge}
      </span>
    );
  }
  if (active) {
    return <span className="rounded-full bg-[var(--brand-viper)]/20 px-2 py-0.5 text-[10px] font-medium text-[var(--brand-viper)]">Sedang Digunakan</span>;
  }
  return <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">Tersedia</span>;
}

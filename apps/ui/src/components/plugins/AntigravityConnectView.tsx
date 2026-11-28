"use client";

import * as React from "react";
import { Check, CheckCircle2, ExternalLink, Loader2, ShieldCheck, Unplug, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AntigravityStatus } from "@/lib/plugins/antigravity-api";
import type { ModelInfo, QuotaStatus } from "@/lib/viper/types";
import type { AntigravityCopy } from "./antigravity-labels";

export const DEFAULT_ANTIGRAVITY_MODELS: readonly ModelInfo[] = [
  {
    id: "gemini-4-hydrogen-sonar",
    name: "Gemini 4 Hydrogen",
    badge: "New",
    description: "Model flagship terbaru Antigravity (High) — teruji dengan tool calling",
  },
  {
    id: "gemini-3.8-flash-tiered",
    name: "Gemini 3.8 Flash",
    badge: "Leaving Soon",
    description: "Model cepat & seimbang Antigravity (Medium) — teruji dengan tool calling",
  },
];

function QuotaPill({ quota, label }: { readonly quota?: QuotaStatus; readonly label: string }) {
  if (quota?.remainingPercent === undefined) return null;
  const pct = Math.max(0, Math.min(100, Math.round(quota.remainingPercent)));
  const low = pct <= 15;
  return (
    <span className={cn(
      "rounded-md border px-1.5 py-0.2 text-[10px] font-medium",
      low ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300" : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    )}>
      {label} {pct}%
    </span>
  );
}

function ModelRow({ model, active, connected, busy, labels, onActivate }: {
  readonly model: ModelInfo;
  readonly active: boolean;
  readonly connected: boolean;
  readonly busy: boolean;
  readonly labels: AntigravityCopy;
  readonly onActivate: () => void;
}) {
  return (
    <div className="flex items-center justify-between rounded-xl border border-border/60 bg-background/80 p-3 transition-colors hover:border-input">
      <div className="min-w-0 flex-1 pr-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-foreground">{model.name}</span>
          {model.badge ? (
            <span className={cn(
              "rounded-md border px-1.5 py-0.2 text-[10px] font-medium",
              /leaving/i.test(model.badge)
                ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                : "border-[var(--brand-viper)]/30 bg-[var(--brand-viper)]/10 text-[var(--brand-viper)]",
            )}>
              {model.badge}
            </span>
          ) : null}
          <QuotaPill quota={model.quota} label={labels.quotaLabel} />
        </div>
        <p className="mt-0.5 truncate text-[11px] text-muted-foreground">{model.description}</p>
      </div>
      {active && connected ? (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
          <Check className="size-3" /> {labels.activeInChat}
        </span>
      ) : (
        <Button type="button" size="sm" variant="outline" disabled={busy || !connected} onClick={onActivate}
          className="h-7 shrink-0 text-xs hover:bg-[var(--brand-viper)] hover:text-white">
          {labels.useModel}
        </Button>
      )}
    </div>
  );
}

function StatusBanner({ status, labels, onSwitchToAuth }: {
  readonly status: AntigravityStatus;
  readonly labels: AntigravityCopy;
  readonly onSwitchToAuth: () => void;
}) {
  if (!status.credentialSaved) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs text-amber-800 dark:text-amber-300">
        <div className="min-w-0">
          <div className="font-semibold">{labels.idleBannerTitle}</div>
          <p className="mt-0.5 text-[11px] opacity-90">{labels.idleBannerDesc}</p>
        </div>
        <Button type="button" size="sm" variant="outline" onClick={onSwitchToAuth} className="h-7 shrink-0 text-xs">
          {labels.goConnect}
        </Button>
      </div>
    );
  }
  const title = status.email ? labels.activeBannerAs(status.email) : labels.activeBannerTitle;
  return (
    <div className="flex items-start justify-between gap-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-800 dark:text-emerald-300">
      <div className="min-w-0">
        <div className="flex items-center gap-2 font-semibold">
          <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
          <span className="truncate">{title}</span>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed opacity-90">{labels.activeBannerDesc}</p>
      </div>
      <Button type="button" size="sm" variant="outline" onClick={onSwitchToAuth}
        className="h-7 shrink-0 border-emerald-500/30 bg-background/70 text-[11px] text-emerald-800 hover:bg-emerald-500/15 dark:text-emerald-200">
        {labels.switchAccountShort}
      </Button>
    </div>
  );
}

export function AntigravityModelsView({ status, models, activeModelId, busy, labels, onActivateModel, onDisconnect, onSwitchToAuth }: {
  readonly status: AntigravityStatus;
  readonly models: readonly ModelInfo[];
  readonly activeModelId?: string;
  readonly busy: boolean;
  readonly labels: AntigravityCopy;
  readonly onActivateModel: (modelId: string) => void;
  readonly onDisconnect: () => void;
  readonly onSwitchToAuth: () => void;
}) {
  const connected = Boolean(status.credentialSaved);
  return (
    <div className="space-y-4">
      <StatusBanner status={status} labels={labels} onSwitchToAuth={onSwitchToAuth} />
      <div className="max-h-72 space-y-2 overflow-y-auto pr-1">
        {models.map((m) => (
          <ModelRow key={m.id} model={m} active={activeModelId === m.id} connected={connected} busy={busy}
            labels={labels} onActivate={() => onActivateModel(m.id)} />
        ))}
      </div>
      {connected ? (
        <div className="flex items-center justify-between border-t border-border/60 pt-2">
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <ShieldCheck className="size-3.5 text-emerald-500" />
            {status.email ?? labels.sourceEncrypted}
          </span>
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onDisconnect}
            className="h-8 gap-1 text-xs text-rose-600 hover:bg-rose-500/10 hover:text-rose-700">
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Unplug className="size-3.5" />}
            {labels.disconnect}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function AttemptNotice({ attempt, labels }: { readonly attempt?: AntigravityStatus["attempt"]; readonly labels: AntigravityCopy }) {
  if (attempt === "waiting") {
    return (
      <p role="status" className="flex items-center gap-1.5 text-xs font-medium text-foreground">
        <Loader2 className="size-3.5 animate-spin text-[var(--brand-viper)]" /> {labels.waiting}
      </p>
    );
  }
  if (attempt === "failed") return <p role="alert" className="text-xs text-destructive">{labels.failed}</p>;
  return null;
}

export function AntigravityConnectView({ status, busy, labels, onLoginGoogle, onConnectLocal }: {
  readonly status: AntigravityStatus | null;
  readonly busy: boolean;
  readonly labels: AntigravityCopy;
  readonly onLoginGoogle: () => void;
  readonly onConnectLocal: () => void;
}) {
  const connected = Boolean(status?.credentialSaved);
  return (
    <div className="space-y-4">
      <p className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs leading-5 text-amber-800 dark:text-amber-300">
        {labels.warning}
      </p>
      <div className="space-y-3 rounded-2xl border border-[var(--brand-viper)]/30 bg-[var(--brand-viper)]/5 p-4 text-xs">
        <span className="block text-sm font-semibold text-foreground">
          {connected ? labels.oauthCardSwitchTitle : labels.oauthCardTitle}
        </span>
        <p className="text-[12px] leading-relaxed text-muted-foreground">{labels.oauthCardDesc}</p>
        <AttemptNotice attempt={status?.attempt} labels={labels} />
        <Button type="button" disabled={busy || !status} onClick={onLoginGoogle}
          className="h-10 w-full gap-2 bg-[var(--brand-viper)] text-xs font-semibold text-white shadow-sm hover:brightness-110">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <ExternalLink className="size-4" />}
          {connected ? labels.switchGoogle : labels.loginGoogle}
        </Button>
      </div>
      <div className="border-t border-border/60 pt-2">
        <div className="flex items-center justify-between gap-3 rounded-xl border border-border/70 bg-muted/20 p-3">
          <div className="min-w-0">
            <span className="block text-xs font-semibold text-foreground">{labels.localCardTitle}</span>
            <span className="block truncate text-[11px] text-muted-foreground">{labels.localCardDesc}</span>
          </div>
          <Button type="button" size="sm" variant="outline" disabled={busy || !status} onClick={onConnectLocal} className="h-8 shrink-0 gap-1.5 text-xs">
            <Zap className="size-3.5 text-[var(--brand-viper)]" /> {labels.connect}
          </Button>
        </div>
      </div>
    </div>
  );
}

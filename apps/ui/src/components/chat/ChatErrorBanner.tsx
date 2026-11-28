"use client";

import * as React from "react";
import { CircleAlert, Cpu, FileQuestion, KeyRound, Loader2, MessageSquarePlus, PauseCircle, RotateCcw, StopCircle, WifiOff, X } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { standaloneAuth } from "@/lib/auth/session";
import { claudeApi } from "@/lib/plugins/claude-api";
import { openSettingsTab } from "@/lib/settings/navigation";
import type { ChatError } from "@/lib/chat/types";
import { cn } from "@/lib/utils";
import { fillComposer } from "./Composer";

type Tone = "warning" | "danger" | "neutral";

const TONES: Readonly<Record<Tone, { readonly bar: string; readonly icon: string }>> = {
  warning: { bar: "bg-amber-500", icon: "text-amber-600 dark:text-amber-400" },
  danger: { bar: "bg-destructive", icon: "text-destructive" },
  neutral: { bar: "bg-muted-foreground/40", icon: "text-muted-foreground" },
};

function isModelLimitError(error: ChatError): boolean {
  return error.kind === "provider" && QUOTA_ERROR_PATTERN.test(error.message);
}

function presentation(error: ChatError, titles: ReturnType<typeof useI18n>["t"]["error"]) {
  if (error.kind === "network") return { tone: "warning" as const, title: titles.network, Icon: WifiOff };
  if (error.kind === "not_found") return { tone: "neutral" as const, title: titles.notFound, Icon: FileQuestion };
  if (isModelLimitError(error)) return { tone: "warning" as const, title: "Model Limit Tercapai", Icon: PauseCircle };
  if (error.kind === "provider") return { tone: "danger" as const, title: "Proses Terhenti / Kendala", Icon: CircleAlert };
  return { tone: "danger" as const, title: titles.title, Icon: CircleAlert };
}

/**
 * Active status card above the composer: replaces passive stoppage with interactive decision options.
 */
export function ChatErrorBanner() {
  const { state } = useChat();
  const [dismissed, setDismissed] = React.useState<object | null>(null);
  if (state.connection === "reconnecting") return <ReconnectingNotice />;
  const error = state.error;
  if (!error || dismissed === error || error.kind === "auth") return null;
  return <ErrorNotice error={error} onDismiss={() => setDismissed(error)} />;
}

function ReconnectingNotice() {
  const { state, driver } = useChat();
  const { t } = useI18n();
  const showStop = state.status === "failed";
  return (
    <Shell tone="warning" role="status">
      <div className="flex w-full items-start gap-3">
        <Loader2 aria-hidden className={cn("mt-0.5 size-4 shrink-0 animate-spin", TONES.warning.icon)} />
        <div className="min-w-0 flex-1">
          <Body title={t.error.reconnecting} message={t.error.reconnectingHint} />
        </div>
        {showStop ? (
          <button
            type="button"
            onClick={() => void driver.stop()}
            className="flex h-7 shrink-0 items-center gap-1 rounded-lg border border-border bg-background px-2 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <StopCircle aria-hidden className="size-3.5" />
            <span>Hentikan</span>
          </button>
        ) : null}
      </div>
    </Shell>
  );
}

const QUOTA_ERROR_PATTERN = /quota|kuota|limit|rate|429|exhausted|habis|saldo|credit|overloaded|unauthorized|401/i;

function useQuotaRecovery(error: ChatError) {
  const [canSwitchApiKey, setCanSwitchApiKey] = React.useState(false);
  const [switching, setSwitching] = React.useState(false);
  const isQuotaOrProvider = error.kind === "provider" || QUOTA_ERROR_PATTERN.test(error.message);
  const canOpenModels = standaloneAuth() && isQuotaOrProvider;

  React.useEffect(() => {
    if (!canOpenModels) return;
    let live = true;
    void claudeApi.status().then((res) => {
      if (!live || !res.ok) return;
      const d = res.data;
      setCanSwitchApiKey(Boolean(d.proConnected && d.hasEnvApiKey && d.activeAuthSource === "claude_pro"));
    });
    return () => { live = false; };
  }, [canOpenModels]);

  return { canSwitchApiKey: canOpenModels && canSwitchApiKey, canOpenModels, switching, setSwitching };
}

function RecoveryActions({ canRetry, canSwitchApiKey, canOpenModels, switching, onSwitchRetry, onOpenModels, onRetry, onGuide, onDismiss }: {
  readonly canRetry: boolean; readonly canSwitchApiKey: boolean; readonly canOpenModels: boolean; readonly switching: boolean;
  readonly onSwitchRetry: () => void; readonly onOpenModels: () => void; readonly onRetry: () => void; readonly onGuide: () => void; readonly onDismiss: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mt-2.5 flex flex-wrap items-center gap-2 border-t border-border/60 pt-2">
      {canRetry ? (
        <button
          type="button"
          onClick={onRetry}
          disabled={switching}
          className="flex h-7 items-center gap-1.5 rounded-lg bg-foreground px-3 text-xs font-medium text-background transition hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        >
          <RotateCcw aria-hidden className="size-3.5" />
          <span>{t.error.retry}</span></button>
      ) : null}
      {canSwitchApiKey ? (
        <button
          type="button"
          onClick={onSwitchRetry}
          disabled={switching}
          className="flex h-7 items-center gap-1.5 rounded-lg border border-[var(--brand-viper)]/40 bg-[var(--brand-viper)]/10 px-2.5 text-xs font-semibold text-[var(--brand-viper)] transition hover:bg-[var(--brand-viper)]/20 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
        >
          {switching ? <Loader2 aria-hidden className="size-3.5 animate-spin" /> : <KeyRound aria-hidden className="size-3.5" />}
          <span>Pindah ke API Key (.env){canRetry ? " & Coba Lagi" : ""}</span>
        </button>
      ) : null}
      {canOpenModels ? (
        <button
          type="button"
          onClick={onOpenModels}
          className="flex h-7 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground transition hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Cpu aria-hidden className="size-3.5 text-muted-foreground" />
          <span>Ganti Model</span>
        </button>
      ) : null}
      <button type="button" onClick={onGuide}
        className="flex h-7 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground transition hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring">
        <MessageSquarePlus aria-hidden className="size-3.5 text-muted-foreground" /><span>Ubah Arahan</span>
      </button>
      <button type="button" onClick={onDismiss}
        className="flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs font-normal text-muted-foreground transition hover:bg-muted hover:text-foreground">
        <StopCircle aria-hidden className="size-3.5" /><span>Hentikan</span>
      </button>
    </div>
  );
}

function ModelLimitDivider() {
  return (
    <div className="mb-2 flex items-center gap-2 text-[11px] font-medium text-amber-700 dark:text-amber-400" aria-hidden>
      <div className="h-px flex-1 bg-amber-500/30" />
      <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5">Model Limit</span>
      <div className="h-px flex-1 bg-amber-500/30" />
    </div>
  );
}

function ErrorNotice({ error, onDismiss }: { readonly error: ChatError; readonly onDismiss: () => void }) {
  const { state, driver } = useChat();
  const { t } = useI18n();
  const { tone, title, Icon } = presentation(error, t.error);
  const modelLimit = isModelLimitError(error);
  const canRetry = error.retryable !== false && state.status === "failed" && state.messages.some((m) => m.role === "user");
  const { canSwitchApiKey, canOpenModels, switching, setSwitching } = useQuotaRecovery(error);
  const [switchError, setSwitchError] = React.useState<string | null>(null);

  const handleSwitchRetry = async () => {
    setSwitching(true); setSwitchError(null);
    try {
      const res = await claudeApi.switchAuth("api_key");
      if (!res.ok) { setSwitchError(res.message || "Gagal pindah ke API Key (.env)."); return; }
      window.dispatchEvent(new CustomEvent("viper:model-changed"));
      if (canRetry) void driver.retry();
      else onDismiss();
    } finally {
      setSwitching(false);
    }
  };

  const handleGuide = () => {
    fillComposer("Coba gunakan cara lain: ");
    onDismiss();
  };

  return (
    <Shell tone={tone} role={modelLimit ? "status" : "alert"}>
      {modelLimit ? <ModelLimitDivider /> : null}
      <div className="flex w-full items-start gap-3">
        <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", TONES[tone].icon)} />
        <div className="min-w-0 flex-1">
          <Body title={title} message={error.message} isModelLimit={modelLimit} />
          {switchError ? <p className="mt-1 text-xs text-destructive">{switchError}</p> : null}
          <RecoveryActions
            canRetry={canRetry}
            canSwitchApiKey={canSwitchApiKey}
            canOpenModels={canOpenModels}
            switching={switching}
            onSwitchRetry={() => void handleSwitchRetry()}
            onOpenModels={() => openSettingsTab("model")}
            onRetry={() => void driver.retry()}
            onGuide={handleGuide}
            onDismiss={onDismiss}
          />
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t.error.dismiss}
          title={t.error.dismiss}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3.5" />
        </button>
      </div>
    </Shell>
  );
}

function Shell({ tone, role, children }: { readonly tone: Tone; readonly role: "alert" | "status"; readonly children: React.ReactNode }) {
  return (
    <div role={role} className="relative flex flex-col overflow-hidden rounded-2xl border border-border bg-card p-3 shadow-xs">
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", TONES[tone].bar)} />
      {children}
    </div>
  );
}

function Body({ title, message, isModelLimit = false }: { readonly title: string; readonly message: string; readonly isModelLimit?: boolean }) {
  return (
    <div className="min-w-0 flex-1 text-[13px] leading-5">
      <p className="font-semibold text-foreground">{title}</p>
      <p className="break-words text-muted-foreground">{message}</p>
      <p className="mt-1 text-[11px] text-muted-foreground/80">
        {isModelLimit
          ? "Pilih Ganti Model untuk beralih ke model lain yang masih memiliki kuota, atau coba lagi nanti."
          : "Apakah Anda ingin melanjutkan dengan mencoba lagi, memberi arahan baru, atau menghentikan proses ini?"}
      </p>
    </div>
  );
}

"use client";

import * as React from "react";
import { CircleAlert, FileQuestion, Loader2, RotateCcw, WifiOff, X } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import type { ChatError } from "@/lib/chat/types";
import { cn } from "@/lib/utils";

type Tone = "warning" | "danger" | "neutral";

const TONES: Readonly<Record<Tone, { readonly bar: string; readonly icon: string }>> = {
  warning: { bar: "bg-amber-500", icon: "text-amber-600 dark:text-amber-400" },
  danger: { bar: "bg-destructive", icon: "text-destructive" },
  neutral: { bar: "bg-muted-foreground/40", icon: "text-muted-foreground" },
};

function presentation(error: ChatError, titles: ReturnType<typeof useI18n>["t"]["error"]) {
  if (error.kind === "network") return { tone: "warning" as const, title: titles.network, Icon: WifiOff };
  if (error.kind === "not_found") return { tone: "neutral" as const, title: titles.notFound, Icon: FileQuestion };
  if (error.kind === "provider") return { tone: "danger" as const, title: titles.provider, Icon: CircleAlert };
  return { tone: "danger" as const, title: titles.title, Icon: CircleAlert };
}

/**
 * Status above the composer: an automatic reconnect in progress (not an error: the run keeps going on the server), or
 * the current error with a title per kind. "Try again" re-sends the last message only where that makes sense
 * (`retryable !== false`, a run that failed before answering), removing the failed attempt first.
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
  const { t } = useI18n();
  return (
    <Shell tone="warning" role="status">
      <Loader2 aria-hidden className={cn("mt-0.5 size-4 shrink-0 animate-spin", TONES.warning.icon)} />
      <Body title={t.error.reconnecting} message={t.error.reconnectingHint} />
    </Shell>
  );
}

function ErrorNotice({ error, onDismiss }: { readonly error: ChatError; readonly onDismiss: () => void }) {
  const { state, driver } = useChat();
  const { t } = useI18n();
  const { tone, title, Icon } = presentation(error, t.error);
  const canRetry = error.retryable !== false && state.status === "failed" && state.messages.some((m) => m.role === "user");
  return (
    <Shell tone={tone} role="alert">
      <Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", TONES[tone].icon)} />
      <Body title={title} message={error.message} />
      <div className="flex shrink-0 items-center gap-1">
        {canRetry ? (
          <button type="button" onClick={() => void driver.retry()}
            className="flex h-7 items-center gap-1.5 rounded-md border border-border bg-background px-2.5 text-xs font-medium text-foreground outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
            <RotateCcw aria-hidden className="size-3.5" />{t.error.retry}
          </button>
        ) : null}
        <button type="button" onClick={onDismiss} aria-label={t.error.dismiss} title={t.error.dismiss}
          className="flex size-7 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
          <X className="size-3.5" />
        </button>
      </div>
    </Shell>
  );
}

function Shell({ tone, role, children }: { readonly tone: Tone; readonly role: "alert" | "status"; readonly children: React.ReactNode }) {
  return (
    <div role={role} className="relative flex items-start gap-3 overflow-hidden rounded-xl border border-border bg-card py-2.5 pl-4 pr-2.5 shadow-xs">
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-1", TONES[tone].bar)} />
      {children}
    </div>
  );
}

function Body({ title, message }: { readonly title: string; readonly message: string }) {
  return (
    <div className="min-w-0 flex-1 text-[13px] leading-5">
      <p className="font-medium text-foreground">{title}</p>
      <p className="break-words text-muted-foreground">{message}</p>
    </div>
  );
}

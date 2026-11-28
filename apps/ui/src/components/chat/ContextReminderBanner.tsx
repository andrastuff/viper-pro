"use client";

import * as React from "react";
import { GitFork, Info, SquarePen, X } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { useModelConfig } from "@/lib/chat/use-model-config";
import {
  computeContextUsage,
  formatCompactTokens,
  splitToNewChat,
  usePendingHandoff,
} from "@/lib/chat/context-handoff";
import { cn } from "@/lib/utils";

const DISMISSED_STORAGE_KEY = "viper:context-reminder-dismissed";
const AUTO_DISMISS_MS = 25_000;

function readDismissedKeys(): Set<string> {
  try {
    const raw = window.localStorage.getItem(DISMISSED_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x): x is string => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function persistDismissedKey(key: string): void {
  try {
    const next = [...readDismissedKeys()].filter((k) => k !== key);
    next.push(key);
    window.localStorage.setItem(DISMISSED_STORAGE_KEY, JSON.stringify(next.slice(-100)));
  } catch {
    // Ignore storage quota / SSR errors
  }
}

/**
 * Dismissible, actionable reminder banner above Composer when context approaches/exceeds model window.
 * Auto-dismisses after 25s and persists dismissal per conversation across page refreshes.
 * Also handles `/split` / `/handoff` / `/compact` events anywhere in chat or embed mode.
 */
export function ContextReminderBanner() {
  const { state } = useChat();
  const { catalog } = useModelConfig();
  const handoff = usePendingHandoff();
  const [dismissedKeys, setDismissedKeys] = React.useState<Set<string>>(() => readDismissedKeys());
  const convKey = state.conversationId ?? "__draft__";

  const dismiss = React.useCallback((key: string) => {
    persistDismissedKey(key);
    setDismissedKeys((prev) => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  }, []);

  const stateRef = React.useRef({ conversationId: state.conversationId, messages: state.messages });
  React.useEffect(() => {
    stateRef.current = { conversationId: state.conversationId, messages: state.messages };
  }, [state.conversationId, state.messages]);

  React.useEffect(() => {
    const onSplit = () => {
      if (stateRef.current.messages.length === 0) return;
      splitToNewChat(stateRef.current);
    };
    window.addEventListener("viper:split-chat", onSplit);
    return () => window.removeEventListener("viper:split-chat", onSplit);
  }, []);

  const usage = state.messages.length > 0
    ? computeContextUsage(state.messages, catalog.current.provider, catalog.current.model, catalog)
    : null;
  const visible = state.messages.length > 0 && handoff === null && !dismissedKeys.has(convKey) && usage !== null && usage.pct >= 80;

  React.useEffect(() => {
    if (!visible) return;
    const timer = window.setTimeout(() => dismiss(convKey), AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [visible, convKey, dismiss]);

  if (!visible || !usage) return null;

  return (
    <BannerCard
      usedTokens={usage.usedTokens}
      windowTokens={usage.windowTokens}
      critical={usage.usedTokens >= usage.windowTokens}
      onSplit={() => splitToNewChat({ conversationId: state.conversationId, messages: state.messages })}
      onNewBlank={() => window.dispatchEvent(new CustomEvent("viper:new-chat"))}
      onDismiss={() => dismiss(convKey)}
    />
  );
}

function BannerCard({ usedTokens, windowTokens, critical, onSplit, onNewBlank, onDismiss }: {
  readonly usedTokens: number;
  readonly windowTokens: number;
  readonly critical: boolean;
  readonly onSplit: () => void;
  readonly onNewBlank: () => void;
  readonly onDismiss: () => void;
}) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const used = formatCompactTokens(usedTokens);
  const limit = formatCompactTokens(windowTokens);
  return (
    <div role="status" className={cn("overflow-hidden rounded-2xl border bg-card px-3.5 py-2.5 text-xs shadow-xs",
      critical ? "border-amber-500/35 bg-amber-500/5" : "border-sky-500/25 bg-sky-500/5")}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <Info aria-hidden className={cn("mt-0.5 size-4 shrink-0",
            critical ? "text-amber-600 dark:text-amber-400" : "text-sky-600 dark:text-sky-400")} />
          <div className="min-w-0">
            <p className="font-semibold text-foreground">
              {isEn
                ? (critical ? `History is very long (est. ~${used} / ${limit})` : `History is getting long (est. ~${used} / ${limit})`)
                : (critical ? `Riwayat sangat panjang (perkiraan ~${used} / ${limit})` : `Riwayat mulai panjang (perkiraan ~${used} / ${limit})`)}
            </p>
            <p className="mt-0.5 text-muted-foreground">
              {isEn
                ? "No need to switch: older history is compacted automatically and you stay in this chat. This number is only an estimate of on-screen text."
                : "Tidak perlu pindah: riwayat lama dipadatkan otomatis dan kamu tetap di obrolan ini. Angka ini hanya perkiraan dari teks di layar."}
            </p>
          </div>
        </div>
        <button type="button" onClick={onDismiss} aria-label={isEn ? "Dismiss context reminder" : "Tutup pengingat konteks"}
          className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
          <X className="size-3.5" />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 pl-6">
        <span className="text-muted-foreground">{isEn ? "Optional:" : "Opsional:"}</span>
        <button type="button" onClick={onSplit}
          className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-accent">
          <GitFork className="size-3.5" />
          <span>{isEn ? "New chat with summary" : "Obrolan baru dengan ringkasan"}</span>
        </button>
        <button type="button" onClick={onNewBlank}
          className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground">
          <SquarePen className="size-3.5" />
          <span>{isEn ? "New Blank Chat" : "Chat Baru Kosong"}</span>
        </button>
      </div>
    </div>
  );
}

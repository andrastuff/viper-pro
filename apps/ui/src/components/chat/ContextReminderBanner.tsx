"use client";

import * as React from "react";
import { AlertTriangle, GitFork, SquarePen, X } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useModelConfig } from "@/lib/chat/use-model-config";
import {
  computeContextUsage,
  formatCompactTokens,
  splitToNewChat,
  usePendingHandoff,
} from "@/lib/chat/context-handoff";
import { usePublishedConversationUsage, type ConversationTokenUsage } from "@/lib/chat/conversation-usage";
import type { ChatMessage } from "@/lib/chat/types";
import type { ModelCatalogResponse } from "@/lib/viper/types";
import { cn } from "@/lib/utils";

interface BannerUsage {
  readonly usedTokens: number;
  readonly windowTokens: number;
  readonly pct: number;
  readonly estimated: boolean;
}

function readRealContext(realUsage: ConversationTokenUsage | null | undefined) {
  if (!realUsage || !realUsage.run || !realUsage.run.lastInput || !realUsage.run.context) return null;
  const used = realUsage.run.lastInput.tokens;
  const window = realUsage.run.context.windowTokens;
  if (used == null || window == null || window <= 0) return null;
  return { usedTokens: used, windowTokens: window, pct: Math.min(100, Math.round((used / window) * 100)), estimated: false };
}

function resolveBannerUsage(
  messages: readonly ChatMessage[],
  catalog: ModelCatalogResponse,
  realUsage: ConversationTokenUsage | null | undefined,
): BannerUsage | null {
  if (messages.length === 0) return null;
  const real = readRealContext(realUsage);
  if (real) return real;
  return { ...computeContextUsage(messages, catalog.current.provider, catalog.current.model, catalog), estimated: true };
}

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

  const realUsage = usePublishedConversationUsage(state.conversationId);
  const usage = resolveBannerUsage(state.messages, catalog, realUsage);
  const visible = handoff === null && !dismissedKeys.has(convKey) && usage !== null && usage.pct >= 80;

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
      estimated={usage.estimated}
      critical={usage.usedTokens >= usage.windowTokens}
      onSplit={() => splitToNewChat({ conversationId: state.conversationId, messages: state.messages })}
      onNewBlank={() => window.dispatchEvent(new CustomEvent("viper:new-chat"))}
      onDismiss={() => dismiss(convKey)}
    />
  );
}

function BannerCard({ usedTokens, windowTokens, estimated, critical, onSplit, onNewBlank, onDismiss }: {
  readonly usedTokens: number;
  readonly windowTokens: number;
  readonly estimated: boolean;
  readonly critical: boolean;
  readonly onSplit: () => void;
  readonly onNewBlank: () => void;
  readonly onDismiss: () => void;
}) {
  const used = `${estimated ? "~" : ""}${formatCompactTokens(usedTokens)}`;
  const limit = formatCompactTokens(windowTokens);
  return (
    <div role="status" className="overflow-hidden rounded-2xl border border-border bg-card px-3.5 py-2.5 text-xs text-foreground shadow-xs dark:bg-muted/40">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <AlertTriangle aria-hidden className={cn("mt-0.5 size-4 shrink-0",
            critical ? "text-rose-600 dark:text-rose-400" : "text-amber-600 dark:text-amber-400")} />
          <div className="min-w-0">
            <p className="font-semibold text-foreground">
              {critical ? `Riwayat melewati jendela model (${used} / ${limit})` : `Konteks mulai penuh (${used} / ${limit})`}
            </p>
            <p className="mt-0.5 text-muted-foreground">
              Pindah ke chat baru sambil membawa ringkasan konteks terakhir agar tetap fokus &amp; hemat kuota.
            </p>
          </div>
        </div>
        <button type="button" onClick={onDismiss} aria-label="Tutup pengingat konteks"
          className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
          <X className="size-3.5" />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 pl-6">
        <button type="button" onClick={onSplit}
          className="inline-flex h-7 items-center gap-1.5 rounded-lg bg-foreground px-2.5 text-xs font-medium text-background hover:opacity-90">
          <GitFork className="size-3.5" />
          <span>Pindah ke Chat Baru (+ Konteks)</span>
        </button>
        <button type="button" onClick={onNewBlank}
          className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-accent">
          <SquarePen className="size-3.5" />
          <span>Chat Baru Kosong</span>
        </button>
      </div>
    </div>
  );
}

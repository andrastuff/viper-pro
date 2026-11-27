"use client";

import * as React from "react";
import { GitFork, Info, SquarePen, X } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useModelConfig } from "@/lib/chat/use-model-config";
import {
  computeContextUsage,
  formatCompactTokens,
  splitToNewChat,
  usePendingHandoff,
} from "@/lib/chat/context-handoff";
import { cn } from "@/lib/utils";

/**
 * Dismissible, actionable reminder banner above Composer when context approaches/exceeds model window.
 * Also handles `/split` / `/handoff` / `/compact` events anywhere in chat or embed mode.
 */
export function ContextReminderBanner() {
  const { state } = useChat();
  const { catalog } = useModelConfig();
  const handoff = usePendingHandoff();
  const [dismissedFor, setDismissedFor] = React.useState<string | null>(null);
  const convKey = state.conversationId ?? "__draft__";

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

  if (state.messages.length === 0 || handoff !== null || dismissedFor === convKey) return null;
  const usage = computeContextUsage(state.messages, catalog.current.provider, catalog.current.model, catalog);
  if (usage.pct < 80) return null;

  return (
    <BannerCard
      usedTokens={usage.usedTokens}
      windowTokens={usage.windowTokens}
      critical={usage.usedTokens >= usage.windowTokens}
      onSplit={() => splitToNewChat({ conversationId: state.conversationId, messages: state.messages })}
      onNewBlank={() => window.dispatchEvent(new CustomEvent("viper:new-chat"))}
      onDismiss={() => setDismissedFor(convKey)}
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
              {critical ? `Riwayat sangat panjang (perkiraan ~${used} / ${limit})` : `Riwayat mulai panjang (perkiraan ~${used} / ${limit})`}
            </p>
            <p className="mt-0.5 text-muted-foreground">
              Tidak perlu pindah: riwayat lama dipadatkan otomatis dan kamu tetap di obrolan ini. Angka ini hanya perkiraan dari teks di layar.
            </p>
          </div>
        </div>
        <button type="button" onClick={onDismiss} aria-label="Tutup pengingat konteks"
          className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground">
          <X className="size-3.5" />
        </button>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 pl-6">
        <span className="text-muted-foreground">Opsional:</span>
        <button type="button" onClick={onSplit}
          className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border bg-background px-2.5 text-xs font-medium text-foreground hover:bg-accent">
          <GitFork className="size-3.5" />
          <span>Obrolan baru dengan ringkasan</span>
        </button>
        <button type="button" onClick={onNewBlank}
          className="inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted-foreground hover:bg-accent hover:text-foreground">
          <SquarePen className="size-3.5" />
          <span>Chat Baru Kosong</span>
        </button>
      </div>
    </div>
  );
}

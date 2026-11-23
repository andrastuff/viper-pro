"use client";

import * as React from "react";
import { PauseCircle, Play } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { usePrefs } from "@/lib/prefs";
import type { ChatMessage } from "@/lib/chat/types";

export function isLimitNotice(text: string): boolean {
  if (!text) return false;
  return /pekerjaan dihentikan karena (mencapai )?batas/i.test(text) ||
    (/batas (token|waktu|langkah|anggaran|output)/i.test(text) && /ketik\s+(\*\*)?lanjut(\*\*)?/i.test(text));
}

function isAlreadyContinued(messageId: string, messages: readonly ChatMessage[]): boolean {
  const index = messages.findIndex((m) => m.id === messageId);
  if (index === -1) return false;
  return messages.slice(index + 1).some((m) => m.role === "user" || m.role === "assistant");
}

function ContinuedDivider() {
  return (
    <div className="my-2 flex items-center gap-2.5 text-xs text-muted-foreground/60 select-none" aria-hidden>
      <div className="h-px flex-1 bg-border/60" />
      <div className="flex items-center gap-1.5 rounded-full border border-border/60 bg-muted/20 px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground">
        <svg className="size-3 text-muted-foreground/70" viewBox="0 0 24 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M1 6 C4 1, 8 11, 12 6 C16 1, 20 11, 23 6" />
        </svg>
        <span>Dilanjutkan</span>
      </div>
      <div className="h-px flex-1 bg-border/60" />
    </div>
  );
}

/**
 * Clean white/grey checkpoint indicator when a run limit is reached.
 * Automatically morphs into a subtle wavy divider once continued, preventing multiple buttons.
 */
export function QuotaLimitAlert({ message }: { readonly message: ChatMessage }) {
  const { state, driver } = useChat();
  const { effort } = usePrefs();
  const [clicked, setClicked] = React.useState(false);
  const continued = clicked || isAlreadyContinued(message.id, state.messages);
  const busy = state.status === "running" || state.status === "queued";

  if (continued) {
    return <ContinuedDivider />;
  }

  const handleContinue = () => {
    setClicked(true);
    void driver.send("lanjut", { effort });
  };

  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-3.5 py-2 text-xs shadow-xs dark:bg-muted/30">
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
          <PauseCircle className="size-4" />
        </span>
        <div className="flex flex-wrap items-center gap-1.5 truncate">
          <span className="font-medium text-foreground">Batas langkah tercapai</span>
          <span className="text-muted-foreground">· Progres tersimpan</span>
        </div>
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={handleContinue}
        className="flex shrink-0 items-center gap-1.5 rounded-full bg-foreground px-3 py-1 text-xs font-semibold text-background shadow-xs transition hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
      >
        <Play className="size-3 fill-current" />
        <span>Lanjutkan</span>
      </button>
    </div>
  );
}

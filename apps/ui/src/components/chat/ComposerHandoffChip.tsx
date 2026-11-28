"use client";

import * as React from "react";
import { ChevronDown, ChevronUp, GitFork, X } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import {
  clearPendingHandoff,
  formatCompactTokens,
  updatePendingHandoffSummary,
  type PendingHandoff,
} from "@/lib/chat/context-handoff";

/** Compact attached chip inside Composer showing the carried-over context ready for the first turn of a new chat. */
export function ComposerHandoffChip({ handoff }: { readonly handoff: PendingHandoff }) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const [expanded, setExpanded] = React.useState(false);

  return (
    <div className="mb-2 rounded-2xl border border-[var(--brand-viper)]/30 bg-[var(--brand-viper)]/5 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 font-medium text-foreground">
          <GitFork aria-hidden className="size-3.5 shrink-0 text-[var(--brand-viper)]" />
          <span className="truncate">
            {isEn
              ? `Previous session context ready (~${formatCompactTokens(handoff.estimatedTokens)} tokens)`
              : `Konteks sesi sebelumnya siap dibawa (~${formatCompactTokens(handoff.estimatedTokens)} token)`}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex items-center gap-1 rounded-lg border border-border bg-background px-2 py-0.5 text-[11px] font-medium text-muted-foreground hover:text-foreground"
          >
            {expanded ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
            <span>{expanded ? (isEn ? "Close" : "Tutup") : (isEn ? "View / Edit" : "Lihat / Edit")}</span>
          </button>
          <button
            type="button"
            onClick={clearPendingHandoff}
            aria-label={isEn ? "Remove carried-over context" : "Hapus konteks lanjutan"}
            title={isEn ? "Cancel carrying over context" : "Batalkan membawa konteks"}
            className="flex size-6 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>
      </div>
      {expanded ? (
        <textarea
          rows={5}
          aria-label={isEn ? "Context summary carried over to new chat" : "Ringkasan konteks yang dibawa ke chat baru"}
          value={handoff.summary}
          onChange={(e) => updatePendingHandoffSummary(e.target.value)}
          className="mt-2 w-full rounded-xl border border-border bg-background p-2 font-mono text-[11px] leading-relaxed text-foreground focus:outline-none focus:ring-2 focus:ring-[var(--brand-viper)]/30"
        />
      ) : null}
    </div>
  );
}

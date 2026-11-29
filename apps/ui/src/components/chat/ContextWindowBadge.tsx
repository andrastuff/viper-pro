"use client";

import * as React from "react";
import { GitFork, SquarePen } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { useModelConfig } from "@/lib/chat/use-model-config";
import {
  computeContextUsage,
  formatCompactTokens,
  splitToNewChat,
} from "@/lib/chat/context-handoff";
import { cn } from "@/lib/utils";

function useClosePopover(open: boolean, ref: React.RefObject<HTMLDivElement | null>, close: () => void) {
  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, ref, close]);
}

/** Interactive header badge showing context usage & instant actions to split or reset conversation. */
export function ContextWindowBadge() {
  const { state } = useChat();
  const { locale } = useI18n();
  const { catalog } = useModelConfig();
  const [open, setOpen] = React.useState(false);
  const boxRef = React.useRef<HTMLDivElement>(null);
  const close = React.useCallback(() => setOpen(false), []);
  useClosePopover(open, boxRef, close);

  if (state.messages.length === 0) return null;

  const { usedTokens, windowTokens, pct, severity } = computeContextUsage(
    state.messages, catalog.current.provider, catalog.current.model, catalog,
  );
  const ringTone = severity === "critical" ? "stroke-amber-500" : severity === "warning" ? "stroke-sky-500" : "stroke-emerald-500";
  const buttonTone = severity === "critical"
    ? "bg-amber-500/10 text-amber-700 hover:bg-amber-500/15 dark:text-amber-400"
    : "text-muted-foreground hover:bg-accent hover:text-foreground";
  const isEn = locale === "en";
  const title = isEn
    ? `Estimated history text: ~${usedTokens.toLocaleString()} of ${windowTokens.toLocaleString()} tokens (rough estimate of on-screen text; older history is compacted automatically). Click for details.`
    : `Perkiraan teks riwayat: ~${usedTokens.toLocaleString()} dari ${windowTokens.toLocaleString()} token (hitungan kasar dari teks di layar; riwayat lama dipadatkan otomatis). Klik untuk detail.`;

  return (
    <div ref={boxRef} className="relative shrink-0">
      <button type="button" onClick={() => setOpen((v) => !v)} title={title} aria-label={title} aria-expanded={open}
        className={cn("flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-1 text-[11px] font-medium transition-colors", buttonTone)}>
        <UsageRing pct={pct} tone={ringTone} />
        <span className="tabular-nums">
          {formatCompactTokens(usedTokens)}
          <span className="hidden text-muted-foreground/60 sm:inline"> / {formatCompactTokens(windowTokens)}</span>
        </span>
      </button>
      {open ? (
        <ContextActionMenu usedTokens={usedTokens} windowTokens={windowTokens} isEn={isEn}
          onSplit={() => { close(); splitToNewChat({ conversationId: state.conversationId, messages: state.messages }); }}
          onNewBlank={() => { close(); window.dispatchEvent(new CustomEvent("viper:new-chat")); }} />
      ) : null}
    </div>
  );
}

/** A small ring that fills with context usage (at least a sliver, so it never looks empty). */
function UsageRing({ pct, tone }: { readonly pct: number; readonly tone: string }) {
  const radius = 6, circumference = 2 * Math.PI * radius;
  const filled = Math.min(100, Math.max(6, pct)) / 100 * circumference;
  return (
    <svg viewBox="0 0 16 16" className="size-4 -rotate-90" aria-hidden="true">
      <circle cx="8" cy="8" r={radius} fill="none" strokeWidth="2" className="stroke-border" />
      <circle cx="8" cy="8" r={radius} fill="none" strokeWidth="2" strokeLinecap="round" strokeDasharray={`${filled} ${circumference}`} className={cn("transition-all", tone)} />
    </svg>
  );
}

function ContextActionMenu({ usedTokens, windowTokens, isEn, onSplit, onNewBlank }: {
  readonly usedTokens: number; readonly windowTokens: number; readonly isEn: boolean;
  readonly onSplit: () => void; readonly onNewBlank: () => void;
}) {
  return (
    <div role="dialog" aria-label={isEn ? "Conversation context options" : "Opsi konteks percakapan"}
      className="absolute right-0 top-full z-30 mt-2 w-72 rounded-2xl border border-border bg-popover p-3 text-xs text-popover-foreground shadow-lg">
      <p className="font-semibold">{isEn ? "Context Management" : "Pengelolaan Konteks"}</p>
      <p className="mt-1 leading-relaxed text-muted-foreground">
        {isEn ? (
          <>
            Estimated on-screen text: <strong>~{usedTokens.toLocaleString()}</strong> / {windowTokens.toLocaleString()} tokens. This is a rough estimate,
            not the exact payload sent to the model. When history exceeds the limit, the server compacts older turns automatically and you stay in this chat.
          </>
        ) : (
          <>
            Perkiraan teks di layar: <strong>~{usedTokens.toLocaleString()}</strong> / {windowTokens.toLocaleString()} token. Ini hitungan kasar,
            bukan ukuran yang dikirim ke model. Saat riwayat melewati batas, server memadatkan giliran lama secara otomatis dan kamu tetap di obrolan ini.
          </>
        )}
      </p>
      <div className="mt-2.5 flex flex-col gap-1.5">
        <p className="text-[11px] font-medium text-muted-foreground">{isEn ? "Optional" : "Opsional"}</p>
        <button type="button" onClick={onSplit}
          className="flex w-full items-center gap-2 rounded-xl border border-border bg-background px-3 py-2 text-left font-medium text-foreground hover:bg-accent">
          <GitFork className="size-3.5 shrink-0" />
          <span>{isEn ? "New chat with summary" : "Obrolan baru dengan ringkasan"}</span>
        </button>
        <button type="button" onClick={onNewBlank}
          className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left font-medium text-muted-foreground hover:bg-accent hover:text-foreground">
          <SquarePen className="size-3.5 shrink-0" />
          <span>{isEn ? "New Blank Chat" : "Chat Baru Kosong"}</span>
        </button>
      </div>
    </div>
  );
}

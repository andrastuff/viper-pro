"use client";

import * as React from "react";
import { CalendarClock, ChevronDown, ChevronUp, Loader2, X } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { dueLabel, parseScheduledPrompt } from "@/lib/chat/followup-text";
import type { ChatMessage } from "@/lib/chat/types";
import type { ScheduledFollowup } from "@/lib/viper/types";
import { useNow } from "./use-now";

/** The prompt of a scheduled run: Viper's own note, shown on the assistant side as a system card, not as the user's bubble. */
/** Indent = Viper avatar (size-7 / size-6) + gap-3, so cards line up with the assistant's text column, not with its avatar. */
const contentIndent = (compact: boolean) => (compact ? "pl-9" : "pl-10");

export function ScheduledPromptCard({ message, compact = false }: { readonly message: ChatMessage; readonly compact?: boolean }) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const parsed = parseScheduledPrompt(message.text);
  const [open, setOpen] = React.useState(false);
  if (!parsed) return null;
  return (
    <div className={`flex justify-start ${contentIndent(compact)}`} data-testid="scheduled-prompt">
      <div className="max-w-[85%] rounded-2xl border border-[var(--brand-viper)]/30 bg-[var(--brand-viper)]/5 px-3 py-2 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          <CalendarClock aria-hidden className="size-3.5 shrink-0 text-[var(--brand-viper)]" />
          <span className="font-medium text-foreground/85">{isEn ? "Scheduled follow-up run by Viper" : "Lanjutan terjadwal dijalankan Viper"}</span>
          {parsed.chain ? <span className="text-muted-foreground/80">· {parsed.chain.depth}/{parsed.chain.max}</span> : null}
          <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open}
            className="ml-auto inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {open ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
            <span>{open ? (isEn ? "Close" : "Tutup") : (isEn ? "Task" : "Tugas")}</span>
          </button>
        </div>
        {open ? <p className="mt-1.5 whitespace-pre-wrap break-words leading-5 text-foreground/80">{parsed.task}</p> : null}
      </div>
    </div>
  );
}

/** Follow-ups that are waiting or running in the open conversation: an indicator that Viper is still working, not idle. */
export function ScheduledFollowups({ compact = false }: { readonly compact?: boolean }) {
  const { state, driver } = useChat();
  const items = state.followups ?? [];
  const now = useNow(items.some((item) => item.phase === "pending"));
  if (items.length === 0) return null;
  return (
    <div className={`flex flex-col gap-1.5 ${contentIndent(compact)}`} aria-live="polite" data-testid="scheduled-followups">
      {items.map((item) => <FollowupRow key={item.id} item={item} now={now} onCancel={() => void driver.cancelFollowup?.(item.id)} />)}
    </div>
  );
}

function FollowupRow({ item, now, onCancel }: { readonly item: ScheduledFollowup; readonly now: number; readonly onCancel: () => void }) {
  const { locale } = useI18n();
  const isEn = locale === "en";
  const running = item.phase === "running";
  const task = item.prompt.split("\n")[0]!.slice(0, 140);
  return (
    <div className="flex max-w-[85%] items-center gap-2.5 rounded-2xl border border-border/70 bg-muted/40 px-3 py-2 text-xs">
      <Loader2 aria-hidden className={running ? "size-3.5 shrink-0 animate-spin text-[var(--brand-viper)]" : "size-3.5 shrink-0 animate-spin text-muted-foreground [animation-duration:2.5s]"} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="font-medium text-foreground/85">{running ? (isEn ? "Running schedule" : "Menjalankan jadwal") : (isEn ? "Scheduled" : "Jadwal menunggu")}</span>
          <span className="text-muted-foreground">· {running ? (isEn ? "in progress" : "sedang berjalan") : (now ? dueLabel(item.dueAt, now) : "")}</span>
        </div>
        <p className="truncate text-muted-foreground" title={item.prompt}>{task}</p>
      </div>
      {!running ? (
        <button type="button" onClick={onCancel} aria-label={isEn ? "Cancel schedule" : "Batalkan jadwal"} title={isEn ? "Cancel schedule" : "Batalkan jadwal"}
          className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <X className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

"use client";

import * as React from "react";
import { PauseCircle, Play, X } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { usePrefs } from "@/lib/prefs";
import { useSendOptions } from "@/lib/chat/use-send-options";
import type { ChatMessage } from "@/lib/chat/types";
import { ChatDivider } from "./ChatDivider";
import { LimitDiagnosticsPanel } from "./LimitDiagnosticsPanel";
import { AUTO_CONTINUE_DELAY_MS, CONTINUE_TEXT, autoContinueAllowed, claimAutoContinue, isContextLimitNotice, isFreshLimit, isTokenBudgetNotice, limitNoticeDetails, splitContextLimitNotice } from "@/lib/chat/auto-continue";
import { useI18n } from "@/lib/i18n";

export { isLimitNotice } from "@/lib/chat/auto-continue";

function isAlreadyContinued(messageId: string, messages: readonly ChatMessage[]): boolean {
  const index = messages.findIndex((m) => m.id === messageId);
  if (index === -1) return false;
  return messages.slice(index + 1).some((m) => m.role === "user" || m.role === "assistant");
}

function ContinuedDivider() {
  return <ChatDivider label="Dilanjutkan" icon={<svg viewBox="0 0 24 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M1 6 C4 1, 8 11, 12 6 C16 1, 20 11, 23 6" /></svg>} />;
}

/** Seconds left before an automatic continue, or null when auto-continue does not apply / was cancelled. */
function useAutoCountdown(active: boolean, onFire: () => void): [number | null, () => void] {
  const [left, setLeft] = React.useState<number | null>(active ? Math.ceil(AUTO_CONTINUE_DELAY_MS / 1000) : null);
  const [cancelled, setCancelled] = React.useState(false);
  const fire = React.useRef(onFire);
  React.useEffect(() => { fire.current = onFire; }, [onFire]);
  React.useEffect(() => {
    if (!active || cancelled) return;
    const started = Date.now();
    const timer = window.setInterval(() => {
      const remaining = Math.ceil((AUTO_CONTINUE_DELAY_MS - (Date.now() - started)) / 1000);
      if (remaining <= 0) { window.clearInterval(timer); setLeft(null); fire.current(); } else setLeft(remaining);
    }, 250);
    return () => window.clearInterval(timer);
  }, [active, cancelled]);
  return [active && !cancelled ? left : null, () => setCancelled(true)];
}

function canAutoContinue(
  retrySafe: boolean,
  fresh: boolean,
  continued: boolean,
  busy: boolean,
  messageId: string,
  messages: readonly ChatMessage[],
  autoContinue: number,
): boolean {
  return retrySafe && fresh && !continued && !busy && autoContinueAllowed(messageId, messages, autoContinue);
}

/**
 * Checkpoint indicator when a run limit is reached. Continues automatically (bounded by the "auto-continue" setting)
 * with a visible countdown and a cancel button; otherwise waits for the user. Morphs into a divider once continued.
 */
export function QuotaLimitAlert({ message, compact = false }: { readonly message: ChatMessage; readonly compact?: boolean }) {
  if (isContextLimitNotice(message.text)) return <OversizeRequest message={message} />;
  return isTokenBudgetNotice(message.text) ? <PastTokenBudget message={message} /> : <ContinueLimit message={message} compact={compact} />;
}

export function AssistantContextNotice({ message, renderAnswer }: {
  readonly message: ChatMessage;
  readonly renderAnswer: (message: ChatMessage) => React.ReactNode;
}) {
  const split = splitContextLimitNotice(message.text);
  if (!split) return renderAnswer(message);
  const hasContent = Boolean(split.answer || message.tools.length || message.timeline?.length
    || message.charts?.length || message.memorySuggestions?.length);
  return <>
    {hasContent ? renderAnswer({ ...message, text: split.answer }) : null}
    <OversizeRequest message={message} />
  </>;
}

function OversizeRequest({ message }: { readonly message: ChatMessage }) {
  const { state } = useChat();
  const { locale } = useI18n();
  if (isAlreadyContinued(message.id, state.messages)) return null;
  return <ChatDivider role="status" label={locale === "en" ? "Request was too large" : "Permintaan terlalu besar"}
    detail={locale === "en" ? "Progress saved. Try a new conversation or smaller attachments."
      : "Progres tersimpan. Coba percakapan baru atau lampiran yang lebih kecil."} />;
}

function PastTokenBudget({ message }: { readonly message: ChatMessage }) {
  const { driver } = useChat();
  const { locale } = useI18n();
  return (
    <div className="space-y-2">
      <ChatDivider label={locale === "en" ? "Run token budget reached" : "Anggaran token run tercapai"} />
      {message.limitMessageId && driver.limitDiagnostics
        ? <LimitDiagnosticsPanel messageId={message.limitMessageId} load={driver.limitDiagnostics.bind(driver)} /> : null}
    </div>
  );
}

function ContinueLimit({ message, compact }: { readonly message: ChatMessage; readonly compact: boolean }) {
  const { state, driver } = useChat();
  const { autoContinue } = usePrefs();
  const options = useSendOptions(compact);
  const [clicked, setClicked] = React.useState(false);
  const continued = clicked || isAlreadyContinued(message.id, state.messages);
  const busy = state.status === "running" || state.status === "queued";
  const handleContinue = React.useCallback(() => {
    setClicked(true);
    void driver.send(CONTINUE_TEXT, options);
  }, [driver, options]);
  const detail = limitNoticeDetails(message.text);
  const [fresh] = React.useState(() => isFreshLimit(message.createdAt));
  const auto = canAutoContinue(detail.retrySafe, fresh, continued, busy, message.id, state.messages, autoContinue);
  const autoFire = React.useCallback(() => { if (claimAutoContinue(message.id)) handleContinue(); }, [message.id, handleContinue]);
  const [secondsLeft, cancelAuto] = useAutoCountdown(auto, autoFire);

  const messageId = message.limitMessageId;
  const diagnostics = messageId && driver.limitDiagnostics
    ? <LimitDiagnosticsPanel key={messageId} messageId={messageId} load={driver.limitDiagnostics.bind(driver)} /> : null;
  if (continued) return <><ContinuedDivider />{diagnostics}</>;
  const card = (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-3.5 py-2 text-xs shadow-xs dark:bg-muted/30">
      <div className="flex min-w-0 items-center gap-2">
        <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
          <PauseCircle className="size-4" />
        </span>
        <div className="flex flex-wrap items-center gap-1.5 truncate" role="status">
          <span className="font-medium text-foreground">{detail.label}</span>
          <span className="text-muted-foreground">
            {secondsLeft !== null ? `· Lanjut otomatis dalam ${secondsLeft} dtk` : detail.subtitle}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {secondsLeft !== null ? (
          <button type="button" onClick={cancelAuto} aria-label="Batalkan lanjut otomatis"
            className="flex items-center gap-1 rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground transition hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring">
            <X className="size-3" /><span>Batal</span>
          </button>
        ) : null}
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
    </div>
  );
  return <>{card}{diagnostics}</>;
}

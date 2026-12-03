"use client";

import * as React from "react";
import { CircleAlert, Loader2, PauseCircle, WifiOff } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import type { ChatError } from "@/lib/chat/types";
import { ChatDivider, type DividerTone } from "./ChatDivider";

/**
 * Why a run stopped, as a centred divider above the composer: no buttons. The old card offered "Coba lagi", which
 * restarted the run and replaced Viper's partial answer, plus provider-specific shortcuts; the user acts by sending the
 * next message (e.g. "lanjut") or changing the model in the composer. The divider goes away with the next message.
 */
const QUOTA_ERROR_PATTERN = /quota|kuota|limit|rate|429|exhausted|habis|saldo|credit|overloaded/i;
const CONNECTION_NOTICE_DELAY_MS = 10_000;

export function stopPresentation(error: ChatError, locale: string): { readonly label: string; readonly tone: DividerTone; readonly Icon: typeof CircleAlert } {
  const en = locale === "en";
  if (error.kind === "network") return { label: en ? "Connection lost" : "Koneksi terputus", tone: "warning", Icon: WifiOff };
  if (error.kind === "provider" && QUOTA_ERROR_PATTERN.test(error.message)) {
    return { label: en ? "Model limit reached" : "Batas model tercapai", tone: "warning", Icon: PauseCircle };
  }
  if (error.kind === "not_found") return { label: en ? "Not found" : "Tidak ditemukan", tone: "neutral", Icon: CircleAlert };
  return { label: en ? "Viper stopped" : "Viper terhenti", tone: "danger", Icon: CircleAlert };
}

export function ChatErrorBanner() {
  const { state } = useChat();
  const { locale, t } = useI18n();
  const reconnecting = state.connection === "reconnecting";
  const [showReconnect, setShowReconnect] = React.useState(false);
  React.useEffect(() => {
    if (!reconnecting) return;
    const timer = window.setTimeout(() => setShowReconnect(true), CONNECTION_NOTICE_DELAY_MS);
    return () => { window.clearTimeout(timer); setShowReconnect(false); };
  }, [reconnecting]);
  if (reconnecting && !state.error) {
    return showReconnect
      ? <ChatDivider role="status" icon={<Loader2 className="animate-spin" />} label={t.error.reconnecting} detail={t.error.reconnectingHint} />
      : null;
  }
  const error = state.error;
  if (!error || error.kind === "auth") return null;
  const { label, tone, Icon } = stopPresentation(error, locale);
  return <ChatDivider role="status" tone={tone} icon={<Icon />} label={label} detail={error.message} />;
}

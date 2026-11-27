"use client";

import * as React from "react";
import { useSyncExternalStore } from "react";
import { X } from "lucide-react";
import { ViperIcon } from "@/components/ui/viper-icon";
import { Button } from "@/components/ui/button";
import { loginUrl, readBrowserToken, standaloneAuth } from "@/lib/auth/session";
import { requestClose } from "@/lib/embed/bridge";
import { useI18n } from "@/lib/i18n";
import { safeNavigate } from "@/lib/nav/safe-navigate";
import { ChatScreen } from "./ChatScreen";

type EmbedGate = "loading" | "standalone" | "signed-out" | "ready";

const noSubscription = () => () => undefined;

function gate(): EmbedGate {
  if (typeof window !== "undefined" && window.self === window.top) return "standalone";
  return readBrowserToken() === null ? "signed-out" : "ready";
}

/** /embed: the panel inside a host app. Opened directly (not framed) it goes to /chat. */
export function EmbedScreen() {
  const state = useSyncExternalStore<EmbedGate>(noSubscription, gate, () => "loading");
  React.useEffect(() => {
    // replace, not assign: opening /embed directly must not leave a redirect entry in the history loop.
    if (state === "standalone") safeNavigate("/chat", undefined, "replace");
  }, [state]);
  if (state === "loading" || state === "standalone") return null;
  if (state === "signed-out") return <SignedOutPanel />;
  return <ChatScreen variant="embed" />;
}

function SignedOutPanel() {
  const { t } = useI18n();
  const signIn = () => {
    const returnTo = document.referrer || window.location.origin;
    window.open(standaloneAuth() ? new URL("/chat", window.location.origin).toString() : loginUrl(returnTo), "_top");
  };
  return (
    <div className="flex h-dvh flex-col bg-background text-foreground">
      <header className="flex h-12 items-center justify-between border-b border-border px-3">
        <div className="flex items-center gap-2">
          <span aria-hidden className="flex size-6 items-center justify-center rounded-md bg-[var(--brand-viper)] text-white"><ViperIcon size={13} /></span>
          <span className="text-sm font-semibold">Ask Viper</span>
        </div>
        <button type="button" onClick={() => requestClose()} aria-label={t.nav.closePanel}
          className="flex size-9 items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground">
          <X className="size-[18px]" />
        </button>
      </header>
      <main className="flex flex-1 flex-col justify-center gap-4 px-6">
        <h1 className="text-lg font-semibold">{t.signin.title}</h1>
        <p className="text-sm leading-6 text-muted-foreground">{t.signin.desc}</p>
        <Button type="button" onClick={signIn} className="self-start">{t.signin.button}</Button>
      </main>
    </div>
  );
}

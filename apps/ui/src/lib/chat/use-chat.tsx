"use client";

export { useAgentActivity } from "@/lib/agents/use-activity";

import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from "react";
import { authRequiredAction, performAuthAction } from "@/lib/auth/auth-required";
import { discardStaleSession } from "@/lib/auth/pro-auth";
import { readBrowserToken } from "@/lib/auth/session";
import { startEmbedBridge } from "@/lib/embed/bridge";
import { createViperClient } from "@/lib/viper/client";
import { HttpChatDriver } from "./http-driver";
import { MockChatDriver } from "./mock-driver";
import { readPageHandlers } from "./read-page";
import type { ChatDriver, ChatState } from "./types";

const ChatContext = createContext<ChatDriver | null>(null);

/** Which driver the app uses: http (real viper-host, default) or NEXT_PUBLIC_VIPER_DRIVER=mock (scripted demo/tests only). */
export function createDefaultDriver(): ChatDriver {
  const kind = process.env.NEXT_PUBLIC_VIPER_DRIVER || "http";
  if (kind === "mock") return new MockChatDriver();
  if (kind === "http") {
    // Same-origin /viper-api rewrite to viper-host; token = launchpad APP_TOKEN cookie (docs/architecture.md).
    const api = createViperClient({ baseUrl: process.env.NEXT_PUBLIC_VIPER_API_URL ?? "/viper-api", getToken: readBrowserToken });
    // Page data is never attached to messages. Inside the embed panel the model may ask for it (read_page),
    // and only then is the open page read (by embed.js, if the host app opted in).
    const embedded = typeof window !== "undefined" && window.self !== window.top;
    // idlePollMs: runs this browser did not start (scheduled follow-ups, another tab) appear live within ~5 s.
    return new HttpChatDriver(api, { idlePollMs: 5_000, ...(embedded ? { clientTools: readPageHandlers() } : {}) });
  }
  throw new Error(`Unknown NEXT_PUBLIC_VIPER_DRIVER=${kind} (use mock or http)`);
}

export interface ChatProviderProps {
  readonly driver?: ChatDriver;
  /** Called once per expired session (error kind `auth`); default: launchpad redirect or `auth-required` to the host app. */
  readonly onAuthRequired?: (state: ChatState) => void;
  readonly children: ReactNode;
}

/**
 * Session expired (401). The cookie is dropped first: the route guard only checks that a session cookie exists, so a
 * token core refuses would let /chat through again and the visitor would bounce /login -> /chat -> /login forever.
 * Inside the embed panel the host app is told instead (no navigation of the iframe).
 */
function defaultAuthRequired(state: ChatState): void {
  const action = authRequiredAction({ href: window.location.href, embedded: window.self !== window.top, conversationId: state.conversationId });
  if (action.kind !== "redirect") return performAuthAction(action);
  void discardStaleSession().finally(() => performAuthAction(action));
}

/** Provide one driver per chat surface (/chat page or /embed panel). Tests can pass their own. */
export function ChatProvider({ driver, onAuthRequired = defaultAuthRequired, children }: ChatProviderProps) {
  const value = useMemo(() => driver ?? createDefaultDriver(), [driver]);
  useAuthExpiry(value, onAuthRequired);
  // Inside the embed.js iframe: postMessage bridge with the host app (ready, context, visibility, unread).
  useEffect(() => (window.self !== window.top ? startEmbedBridge(value) : undefined), [value]);
  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

/** Reacts to a 401 from viper-host exactly once per error (not on every re-render). */
function useAuthExpiry(driver: ChatDriver, onAuthRequired: (state: ChatState) => void): void {
  const handled = useRef<unknown>(null);
  useEffect(() => driver.subscribe(() => {
    const state = driver.getState();
    if (state.error?.kind !== "auth" || handled.current === state.error) return;
    handled.current = state.error;
    onAuthRequired(state);
  }), [driver, onAuthRequired]);
}

export interface UseChat {
  readonly state: ChatState;
  readonly driver: ChatDriver;
}

/** The only entry point for UI components: current state + actions (driver methods). */
export function useChat(): UseChat {
  const driver = useContext(ChatContext);
  if (driver === null) throw new Error("useChat must be used inside <ChatProvider>");
  const state = useSyncExternalStore(driver.subscribe, driver.getState, driver.getState);
  return { state, driver };
}

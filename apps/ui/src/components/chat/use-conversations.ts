"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { displayTitle } from "@/lib/chat/context-handoff";
import { BUSY_STATUSES, type ChatDriver, type ConversationSummary, type RunStatus } from "@/lib/chat/types";
import { historyVersion, subscribeHistory } from "@/lib/chat/history-events";

export { refreshHistory } from "@/lib/chat/history-events";

/** Per-driver cache so remounting the sidebar/tabs renders immediately without flashing the skeleton. */
const driverCache = new WeakMap<ChatDriver, readonly ConversationSummary[]>();

/**
 * The user's conversations from the host. Loads when `enabled`, immediately on first mount (even while
 * a run is active) and refreshes after a run settles or refreshHistory(). Retries if the initial load fails,
 * and preserves the last known list across background refresh failures or tab switches.
 */
export function useConversations(driver: ChatDriver, conversationId: string | null, status: RunStatus, enabled = true) {
  const cached = driverCache.get(driver) ?? null;
  const [list, setList] = useState<readonly ConversationSummary[] | null>(cached);
  const settled = !BUSY_STATUSES.includes(status);
  const revision = useSyncExternalStore(subscribeHistory, historyVersion, () => 0);
  useEffect(() => {
    const currentCached = driverCache.get(driver);
    if (currentCached && list === null) setList(currentCached);
  }, [driver, list]);
  useEffect(() => {
    if (!enabled) return;
    // Allow initial load even if a run is currently active; only defer background refreshes until settled.
    if (!settled && driverCache.has(driver)) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    const load = () => {
      driver.listConversations().then(
        (items) => {
          if (!active) return;
          driverCache.set(driver, items);
          setList(items);
        },
        () => {
          if (!active || driverCache.has(driver)) return;
          const delayMs = Math.min(8_000, 1_500 * Math.pow(2, attempt++));
          timer = setTimeout(load, delayMs);
        },
      );
    };
    load();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [driver, conversationId, settled, enabled, revision]);
  // A continued chat's first prompt is the handoff brief: never show that as its title.
  return useMemo(() => list?.map((item) => {
    const title = displayTitle(item.title);
    return title === item.title ? item : { ...item, title };
  }) ?? null, [list]);
}

export interface HistoryGroup {
  readonly key: "pinned" | "today" | "week" | "older";
  readonly items: readonly ConversationSummary[];
}

/** Pinned first (in pin order), then by last activity: today, previous 7 days, older. Empty groups dropped. */
export function groupConversations(list: readonly ConversationSummary[], pinned: readonly string[], now = Date.now()): HistoryGroup[] {
  const day = 86_400_000;
  const pinnedItems = pinned.map((id) => list.find((item) => item.id === id)).filter((item): item is ConversationSummary => item !== undefined);
  const rest = list.filter((item) => !pinned.includes(item.id));
  const groups: HistoryGroup[] = [
    { key: "pinned", items: pinnedItems },
    { key: "today", items: rest.filter((item) => now - item.updatedAt < day) },
    { key: "week", items: rest.filter((item) => now - item.updatedAt >= day && now - item.updatedAt < 7 * day) },
    { key: "older", items: rest.filter((item) => now - item.updatedAt >= 7 * day) },
  ];
  return groups.filter((group) => group.items.length > 0);
}

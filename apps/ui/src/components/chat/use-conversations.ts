"use client";

import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { displayTitle } from "@/lib/chat/context-handoff";
import { BUSY_STATUSES, type ChatDriver, type ConversationSummary, type RunStatus } from "@/lib/chat/types";
import { historyVersion, subscribeHistory } from "@/lib/chat/history-events";

export { refreshHistory } from "@/lib/chat/history-events";

/**
 * The user's conversations from the host. Loads when `enabled`, after a run settles and after
 * refreshHistory(). A failed load keeps the previous list.
 */
export function useConversations(driver: ChatDriver, conversationId: string | null, status: RunStatus, enabled = true) {
  const [list, setList] = useState<readonly ConversationSummary[] | null>(null);
  const settled = !BUSY_STATUSES.includes(status);
  const revision = useSyncExternalStore(subscribeHistory, historyVersion, () => 0);
  useEffect(() => {
    if (!enabled || !settled) return;
    let active = true;
    driver.listConversations().then((items) => { if (active) setList(items); }, () => undefined);
    return () => { active = false; };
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

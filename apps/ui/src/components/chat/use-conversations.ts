"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BUSY_STATUSES, type ChatDriver, type ConversationSummary, type RunStatus } from "@/lib/chat/types";
import { historyVersion, subscribeHistory } from "@/lib/chat/history-events";

export { refreshHistory } from "@/lib/chat/history-events";

/**
 * The user's conversations from the host. Loads when `enabled`, after a run settles and after
 * refreshHistory(). A failed load keeps the previous list.
 */
export function useConversations(driver: ChatDriver, conversationId: string | null, status: RunStatus, enabled = true) {
  return useConversationPages(driver, conversationId, status, enabled).list;
}

/** Appends a page, skipping conversations already listed (a page boundary can shift while new chats arrive). */
function appendPage(current: readonly ConversationSummary[] | null, page: readonly ConversationSummary[]): readonly ConversationSummary[] {
  const known = new Set((current ?? []).map((item) => item.id));
  return [...(current ?? []), ...page.filter((item) => !known.has(item.id))];
}

/** A fresh first page in front of the older pages already loaded (an item that moved up is taken from the fresh page). */
function mergeFirstPage(current: readonly ConversationSummary[] | null, first: readonly ConversationSummary[]): readonly ConversationSummary[] {
  const fresh = new Set(first.map((item) => item.id));
  return [...first, ...(current ?? []).filter((item) => !fresh.has(item.id))];
}

const PAGE_SIZE = 50;
const INITIAL_RETRY_MS = 1_500;
const MAX_INITIAL_RETRIES = 5;

/**
 * The history plus infinite scroll: `loadMore` fetches the next page (one request at a time) until the host has no more.
 * Opening a chat or a settled run refreshes the first page and keeps the older pages already loaded (the open chat
 * stays listed); refreshHistory() (delete, rename) starts over. On page reload while a run is already active, the
 * initial load runs immediately and retries transient errors instead of staying stuck until New Chat is clicked.
 */
export function useConversationPages(driver: ChatDriver, conversationId: string | null, status: RunStatus, enabled = true) {
  const [list, setList] = useState<readonly ConversationSummary[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [stalled, setStalled] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const loading = useRef(false);
  const hasLoaded = useRef(false);
  const retries = useRef(0);
  const seenRevision = useRef<number | null>(null);
  const settled = !BUSY_STATUSES.includes(status);
  const revision = useSyncExternalStore(subscribeHistory, historyVersion, () => 0);

  useEffect(() => {
    const needsInitial = !hasLoaded.current;
    if (!enabled || (!settled && !needsInitial)) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const restart = seenRevision.current !== revision;
    driver.listConversations().then((items) => {
      if (!active) return;
      hasLoaded.current = true;
      retries.current = 0;
      seenRevision.current = revision;
      setList((current) => (restart ? items : mergeFirstPage(current, items)));
      if (restart) setHasMore(driver.moreConversations !== undefined && items.length >= PAGE_SIZE);
      setStalled(false);
    }, () => {
      if (!active || !needsInitial || retries.current >= MAX_INITIAL_RETRIES) return;
      retries.current += 1;
      timer = setTimeout(() => setRetryTick((n) => n + 1), INITIAL_RETRY_MS);
    });
    return () => { active = false; clearTimeout(timer); };
  }, [driver, conversationId, settled, enabled, revision, retryTick]);
  const loadMore = useCallback(async () => {
    if (!hasMore || loading.current || !driver.moreConversations) return;
    loading.current = true;
    try {
      const page = await driver.moreConversations();
      if (page === null || page.length === 0) setHasMore(false);
      else setList((current) => appendPage(current, page));
      setStalled(false);
    } catch { setStalled(true); } // keep the list and the button (expired session, network): no silent end
    finally { loading.current = false; }
  }, [driver, hasMore]);
  return { list, hasMore, stalled, loadMore };
}

export interface HistoryGroup {
  readonly key: "waiting" | "pinned" | "today" | "week" | "older";
  readonly items: readonly ConversationSummary[];
}

/**
 * Waiting for the user's answer first, then pinned (in pin order), then by last activity: today, previous 7 days, older.
 * Empty groups dropped.
 */
export function groupConversations(all: readonly ConversationSummary[], pinned: readonly string[], now = Date.now()): HistoryGroup[] {
  const day = 86_400_000;
  const list = all.filter((item) => !item.waiting);
  const pinnedItems = pinned.map((id) => list.find((item) => item.id === id)).filter((item): item is ConversationSummary => item !== undefined);
  const rest = list.filter((item) => !pinned.includes(item.id));
  const groups: HistoryGroup[] = [
    { key: "waiting", items: all.filter((item) => item.waiting) },
    { key: "pinned", items: pinnedItems },
    { key: "today", items: rest.filter((item) => now - item.updatedAt < day) },
    { key: "week", items: rest.filter((item) => now - item.updatedAt >= day && now - item.updatedAt < 7 * day) },
    { key: "older", items: rest.filter((item) => now - item.updatedAt >= 7 * day) },
  ];
  return groups.filter((group) => group.items.length > 0);
}

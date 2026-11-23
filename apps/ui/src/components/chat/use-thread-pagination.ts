"use client";

import * as React from "react";
import type { ChatMessage } from "@/lib/chat/types";

export const DEFAULT_PAGE_SIZE = 20;

export function getMessageLimit(): number {
  if (typeof process !== "undefined" && process.env?.NEXT_PUBLIC_CHAT_MESSAGE_LIMIT) {
    const parsed = Number(process.env.NEXT_PUBLIC_CHAT_MESSAGE_LIMIT);
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
  }
  return DEFAULT_PAGE_SIZE;
}

function useScrollCompensation(
  scrollRef: React.RefObject<HTMLDivElement | null>,
  pinnedToBottomRef: React.MutableRefObject<boolean>,
  prevScrollHeightRef: React.MutableRefObject<number | null>,
  prevScrollTopRef: React.MutableRefObject<number | null>,
  conversationId: string | null,
  visibleMessages: readonly ChatMessage[],
) {
  React.useLayoutEffect(() => {
    pinnedToBottomRef.current = true;
    prevScrollHeightRef.current = null;
    prevScrollTopRef.current = null;
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [conversationId, pinnedToBottomRef, prevScrollHeightRef, prevScrollTopRef, scrollRef]);

  React.useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (prevScrollHeightRef.current !== null && prevScrollTopRef.current !== null) {
      el.scrollTop = prevScrollTopRef.current + (el.scrollHeight - prevScrollHeightRef.current);
      prevScrollHeightRef.current = null;
      prevScrollTopRef.current = null;
    } else if (pinnedToBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [visibleMessages, pinnedToBottomRef, prevScrollHeightRef, prevScrollTopRef, scrollRef]);
}

export function useThreadPagination(messages: readonly ChatMessage[], conversationId: string | null) {
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const pinnedToBottomRef = React.useRef(true);
  const prevScrollHeightRef = React.useRef<number | null>(null);
  const prevScrollTopRef = React.useRef<number | null>(null);

  const pageSize = getMessageLimit();
  const total = messages.length;

  const [prevConvId, setPrevConvId] = React.useState(conversationId);
  const [prevTotal, setPrevTotal] = React.useState(total);
  const [visibleCount, setVisibleCount] = React.useState<number>(pageSize);
  const [isPinned, setIsPinned] = React.useState(true);

  if (conversationId !== prevConvId) {
    setPrevConvId(conversationId);
    setVisibleCount(pageSize);
  }
  if (total !== prevTotal) {
    const diff = total - prevTotal;
    setPrevTotal(total);
    if (diff > 0) setVisibleCount((prev) => prev + diff);
    else setVisibleCount((prev) => Math.min(total, prev));
  }

  const hasMore = visibleCount < total;
  const remaining = Math.max(0, total - visibleCount);
  const visibleMessages = hasMore ? messages.slice(-visibleCount) : messages;

  const loadPrevious = React.useCallback(() => {
    if (!hasMore || prevScrollHeightRef.current !== null) return;
    const el = scrollRef.current;
    if (el) {
      prevScrollHeightRef.current = el.scrollHeight;
      prevScrollTopRef.current = el.scrollTop;
    }
    setVisibleCount((prev) => Math.min(total, prev + pageSize));
  }, [hasMore, total, pageSize]);

  const scrollToBottom = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    pinnedToBottomRef.current = true;
    setIsPinned(true);
  }, []);

  const onScroll = React.useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const pinned = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    pinnedToBottomRef.current = pinned;
    setIsPinned(pinned);
    if (el.scrollTop < 50 && hasMore && prevScrollHeightRef.current === null) loadPrevious();
  }, [hasMore, loadPrevious]);

  useScrollCompensation(scrollRef, pinnedToBottomRef, prevScrollHeightRef, prevScrollTopRef, conversationId, visibleMessages);

  return { scrollRef, visibleMessages, hasMore, remaining, total, pageSize, loadPrevious, onScroll, isPinned, scrollToBottom };
}

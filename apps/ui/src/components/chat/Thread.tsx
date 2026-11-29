"use client";

import * as React from "react";
import { ArrowUpRight, History } from "lucide-react";
import { useChat } from "@/lib/chat/use-chat";
import { useI18n } from "@/lib/i18n";
import { firstName, useProfile } from "@/lib/profile";
import { isProEdition } from "@/lib/edition";
import { cn } from "@/lib/utils";
import { MessageItem } from "./MessageItem";
import { ScheduledFollowups } from "./ScheduledFollowups";
import { useThreadPagination } from "./use-thread-pagination";

/**
 * The conversation: empty state with greeting and starters, or paginated messages with
 * scroll-to-load / button to load earlier history while preserving scroll anchor.
 */
export function Thread({ compact = false, onSuggestion }: { readonly compact?: boolean; readonly onSuggestion: (prompt: string) => void }) {
  const { state } = useChat();
  const { t } = useI18n();
  const { scrollRef, visibleMessages, hasMore, remaining, total, pageSize, loadPrevious, onScroll, isPinned, scrollToBottom } =
    useThreadPagination(state.messages, state.conversationId);

  const isWriting = state.status === "running" || state.status === "queued" || state.messages.some((m) => m.streaming);
  const showScrollDown = !isPinned && isWriting;

  return (
    <div className="relative flex flex-1 min-h-0 overflow-hidden">
      <div ref={scrollRef} onScroll={onScroll} className="thread-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className={cn("mx-auto flex w-full flex-col", compact ? "gap-5 px-3 pb-[calc(var(--dock-h,0px)+1rem)] pt-4" : "gap-7 px-6 pb-[calc(var(--dock-h,0px)+2rem)] pt-8 sm:px-8")}>
          {state.messages.length === 0 ? (
            <EmptyState compact={compact} onSuggestion={onSuggestion} />
          ) : (
            <>
              {hasMore ? (
                <div className="flex justify-center pt-1 pb-2">
                  <button
                    type="button"
                    onClick={loadPrevious}
                    className="flex items-center gap-2 rounded-full border border-border bg-background/80 px-3.5 py-1.5 text-xs font-medium text-muted-foreground shadow-sm backdrop-blur transition-colors hover:border-ring/40 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <History className="size-3.5 text-muted-foreground" />
                    <span>{t.thread.loadPrevious(remaining)}</span>
                  </button>
                </div>
              ) : total > pageSize ? (
                <div className="py-2 text-center text-xs text-muted-foreground/60">
                  {t.thread.allLoaded}
                </div>
              ) : null}
              {visibleMessages.map((message) => (
                <MessageItem key={message.id} message={message} compact={compact} />
              ))}
              <ScheduledFollowups compact={compact} />
            </>
          )}
        </div>
      </div>
      {showScrollDown ? (
        <div className="absolute bottom-[calc(var(--dock-h,0px)+0.75rem)] left-1/2 -translate-x-1/2 z-20 pointer-events-none">
          <button
            type="button"
            onClick={scrollToBottom}
            className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-border bg-background/95 px-3.5 py-1.5 text-xs font-semibold text-foreground shadow-lg backdrop-blur transition hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span>{t.thread.newMessages}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function EmptyState({ compact, onSuggestion }: { readonly compact?: boolean; readonly onSuggestion: (prompt: string) => void }) {
  const { t } = useI18n();
  const profile = useProfile();
  const name = profile ? firstName(profile.name) : "";
  const isPro = isProEdition();
  const subtitle = isPro ? t.empty.proSubtitle : compact ? t.empty.embedSubtitle : t.empty.subtitle;
  const suggestions = isPro ? t.empty.proSuggestions : t.empty.suggestions;

  return (
    <div className={cn("flex flex-col", compact ? "gap-5 px-1 pt-4" : "gap-6 pt-[12vh]")}>
      <div className="space-y-2">
        <h1 className={cn("font-semibold tracking-tight", compact ? "text-lg" : "text-2xl")}>
          {name ? t.empty.greeting(name) : t.empty.greetingAnon}
        </h1>
        <p className="max-w-xl text-sm leading-6 text-muted-foreground">{subtitle}</p>
      </div>
      <div className={cn("grid gap-2", compact ? "grid-cols-1" : "grid-cols-1 sm:grid-cols-2")}>
        {suggestions.map((item) => (
          <button key={item.title} type="button" onClick={() => onSuggestion(item.prompt)}
            className={cn("group flex items-center justify-between gap-3 rounded-xl border border-border text-left text-sm text-foreground outline-none transition-colors hover:border-ring/40 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
              compact ? "px-3 py-2.5" : "px-3.5 py-3")}>
            <span>{item.title}</span>
            <ArrowUpRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" />
          </button>
        ))}
      </div>
    </div>
  );
}

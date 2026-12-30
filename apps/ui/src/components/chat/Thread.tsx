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
import { BranchBanner } from "./branching";
import { usePartialAnswers } from "./use-partial-answers";
import { useThreadPagination } from "./use-thread-pagination";

/**
 * The conversation: empty state with greeting and starters, or paginated messages with
 * scroll-to-load / button to load earlier history while preserving scroll anchor.
 */
export function Thread({ compact = false, onSuggestion }: { readonly compact?: boolean; readonly onSuggestion: (prompt: string) => void }) {
  const { state, driver } = useChat();
  const { t } = useI18n();
  const partials = usePartialAnswers();
  const fetchOlder = React.useCallback((beforeApply: () => void) =>
    driver.loadOlderMessages?.(beforeApply) ?? Promise.resolve(false), [driver]);
  const { scrollRef, visibleMessages, hasMore, remaining, total, pageSize, loadPrevious, olderState, onScroll, isPinned, scrollToBottom } =
    useThreadPagination(state.messages, state.conversationId, state.hasOlderMessages ? fetchOlder : undefined);

  const showScrollDown = !isPinned && writing(state);

  return (
    <div className="relative flex flex-1 min-h-0 overflow-hidden">
      <div ref={scrollRef} onScroll={onScroll} className="thread-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <div className={cn("mx-auto flex w-full flex-col", compact ? "gap-3 px-3 pt-3 pb-6" : "max-w-3xl gap-4 px-4 pt-4 pb-7 sm:gap-5 sm:pt-5")}>
          {state.messages.length === 0 && !hasMore ? (
            <EmptyState compact={compact} onSuggestion={onSuggestion} />
          ) : (
            <>
              {hasMore ? (
                <LoadPrevious state={olderState} remaining={remaining} onClick={loadPrevious} />
              ) : total > pageSize ? (
                <div className="py-2 text-center text-xs text-muted-foreground/60">
                  {t.thread.allLoaded}
                </div>
              ) : null}
              <BranchBanner hidden={hasMore} />
              {visibleMessages.map((message) => (
                <MessageItem key={message.id} message={message} compact={compact} partial={partials.get(message.answerId ?? "")} />
              ))}
              <ScheduledFollowups />
            </>
          )}
        </div>
      </div>
      {showScrollDown ? (
        <div className="pointer-events-none absolute bottom-5 left-1/2 z-20 -translate-x-1/2">
          <button
            type="button"
            onClick={scrollToBottom}
            className="pointer-events-auto flex items-center gap-1.5 rounded-full border border-border/90 bg-background/95 px-3.5 py-1.5 text-xs font-semibold text-foreground shadow-md ring-1 ring-black/5 backdrop-blur transition hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring dark:ring-white/10"
          >
            <span>{t.thread.newMessages}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}

function writing(state: ReturnType<typeof useChat>["state"]): boolean {
  return state.status === "running" || state.status === "queued" || state.messages.some(message => message.streaming);
}

function LoadPrevious({ state, remaining, onClick }: {
  readonly state: ReturnType<typeof useThreadPagination>["olderState"];
  readonly remaining: number;
  readonly onClick: () => void;
}) {
  const { t } = useI18n();
  const label = state === "failed" ? t.thread.retryPrevious : state === "loading" ? t.thread.loadingPrevious : t.thread.loadPrevious(remaining);
  return (
    <div className="flex justify-center pt-1 pb-2">
      <button type="button" onClick={onClick} disabled={state === "loading"}
        className="flex items-center gap-2 rounded-full border border-border bg-background/80 px-3.5 py-1.5 text-xs font-medium text-muted-foreground shadow-sm backdrop-blur transition-colors hover:border-ring/40 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <History aria-hidden className="size-3.5" />
        <span>{label}</span>
      </button>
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

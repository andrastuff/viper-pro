import { useSyncExternalStore } from "react";

interface TokenUsageTotals {
  readonly tokens: number | null;
  readonly calls: number;
  readonly reportedCalls: number;
  readonly inputTokens?: number | null;
  readonly outputTokens?: number | null;
  readonly cacheReadTokens?: number | null;
  readonly cacheWriteTokens?: number | null;
  readonly cacheInputTokens?: number | null;
}

export interface ContextOptimizationState {
  readonly windowTokens: number | null;
  readonly compactAtTokens: number | null;
  readonly inputMessages: number | null;
  readonly selectedMessages: number | null;
  readonly omittedMessages: number | null;
  readonly intraTurnCount: number;
}

export interface ConversationTokenUsage {
  readonly conversation: TokenUsageTotals;
  readonly run: (TokenUsageTotals & {
    readonly id: string;
    readonly active: boolean;
    readonly lastInput: {
      readonly model: string;
      readonly tokens: number | null;
      readonly cacheReadTokens?: number | null;
      readonly cacheWriteTokens?: number | null;
    } | null;
    readonly context?: ContextOptimizationState | null;
  }) | null;
}

/** Provider-reported prompt cache hit percentage (0–100, 1 decimal), or null when unavailable. */
export function cacheHitPercent(
  cacheReadTokens: number | null | undefined,
  inputTokens: number | null | undefined,
): number | null {
  if (cacheReadTokens == null || inputTokens == null || inputTokens <= 0) return null;
  return Math.round((Math.min(cacheReadTokens, inputTokens) / inputTokens) * 1000) / 10;
}

const publishedUsage = new Map<string, ConversationTokenUsage | null>();
const listeners = new Set<() => void>();
const notify = () => { for (const fn of listeners) fn(); };

export function publishConversationUsage(conversationId: string, usage: ConversationTokenUsage | null): void {
  publishedUsage.set(conversationId, usage);
  notify();
}

export function usePublishedConversationUsage(conversationId: string | null): ConversationTokenUsage | null | undefined {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    () => (conversationId ? publishedUsage.get(conversationId) : undefined),
    () => undefined,
  );
}

import type { ViperClient } from "@/lib/viper/client";
import type { ConversationSnapshot } from "@/lib/viper/types";
import { handoffConversationTitle } from "./context-handoff";
import { chatError, messagesFromHistory } from "./http-mapping";
import { fetchFollowupsList, resolveForeignRunAction, sameFollowups, type ActiveRun } from "./http-driver-helpers";
import type { SessionHistory } from "./session-history";
import type { InputQueue } from "./steering";
import { beforeActiveTurn } from "./timeline";
import { EMPTY_CHAT, type ChatMessage, type ChatState } from "./types";
import { ConversationWindow } from "./conversation-window";
import { watchIdle } from "./idle-watch";

export async function openConversationSnapshot(ctx: {
  readonly api: ViperClient;
  readonly conversationId: string;
  readonly generation: number;
  readonly getGeneration: () => number;
  readonly history: SessionHistory;
  readonly queue: InputQueue;
  readonly recent: () => Promise<ConversationSnapshot | undefined>;
  readonly replace: (state: ChatState) => void;
  readonly set: (patch: Partial<ChatState>) => void;
  readonly setSeenMessages: (count: number | undefined) => void;
  readonly attach: (active: ActiveRun) => void;
}): Promise<void> {
  ctx.replace({ ...EMPTY_CHAT, conversationId: ctx.conversationId, queued: ctx.queue.load(ctx.conversationId) });
  try {
    const recent = await ctx.recent();
    const snapshot = recent ?? await ctx.api.conversation(ctx.conversationId);
    if (ctx.generation !== ctx.getGeneration()) return;
    ctx.history.remember(ctx.conversationId, handoffConversationTitle(snapshot.title ?? "Percakapan"), snapshot.updatedAt);
    const messages = messagesFromHistory(snapshot.messages);
    ctx.set(openedHistory(snapshot, messages, recent !== undefined));
    if (!snapshot.activeRun) ctx.setSeenMessages(snapshot.messages.length);
    if (snapshot.activeRun) ctx.attach(snapshot.activeRun);
  } catch (error) {
    if (ctx.generation !== ctx.getGeneration()) return;
    ctx.set({ error: chatError(error) });
  }
}

function openedHistory(snapshot: ConversationSnapshot, messages: readonly ChatMessage[], paged: boolean): Partial<ChatState> {
  return {
    messages: !paged && snapshot.activeRun ? beforeActiveTurn(messages, snapshot.activeRun.firstMessageId) : messages,
    hasOlderMessages: Boolean(snapshot.olderCursor),
  };
}

async function pollForeignRun(ctx: {
  readonly api: ViperClient;
  readonly signal: AbortSignal;
  readonly runId: string | undefined;
  readonly seenMessages: number | undefined;
  readonly getState: () => ChatState;
  readonly isIdle: () => boolean;
  readonly clearNetworkError: () => void;
  readonly paged: (id: string, stillOpen: () => boolean) => Promise<ConversationSnapshot | null | undefined>;
  readonly hasOlder: () => boolean;
  readonly setSeenMessages: (count: number | undefined) => void;
  readonly set: (patch: Partial<ChatState>) => void;
  readonly attach: (active: ActiveRun) => void;
}): Promise<void> {
  const id = ctx.getState().conversationId;
  if (id === null || !ctx.isIdle()) return;
  const stillOpen = () => !ctx.signal.aborted && ctx.getState().conversationId === id && ctx.isIdle();
  const paged = await ctx.paged(id, stillOpen);
  if (!stillOpen()) return;
  if (paged !== undefined) {
    ctx.clearNetworkError();
    if (paged) applyConversationChanges(ctx, paged);
    return;
  }
  const snapshot = await ctx.api.conversation(id);
  if (!stillOpen()) return;
  ctx.clearNetworkError();
  applyLegacySnapshot(ctx, snapshot);
}

function applyLegacySnapshot(ctx: Parameters<typeof pollForeignRun>[0], snapshot: ConversationSnapshot): void {
  const action = resolveForeignRunAction(snapshot, ctx.runId, ctx.seenMessages, ctx.getState().status);
  if (action.kind === "attach") {
    ctx.setSeenMessages(undefined);
    ctx.set({ messages: action.messages, error: null });
    ctx.attach(action.active);
  } else if (action.kind === "sync") {
    ctx.set({ messages: action.messages, error: null, ...(action.resetFailed ? { status: "idle" } : {}) });
  } else if (action.seenCount !== undefined) {
    ctx.setSeenMessages(action.seenCount);
  }
}

function applyConversationChanges(
  ctx: Parameters<typeof pollForeignRun>[0], page: ConversationSnapshot,
): void {
  const current = ctx.getState();
  const messages = reconcileHistory(messagesFromHistory(page.messages), current.messages);
  const active = page.activeRun;
  ctx.set({ messages, hasOlderMessages: ctx.hasOlder(),
    ...(current.status === "failed" && !active && messages.at(-1)?.id !== current.messages.at(-1)?.id ? { status: "idle", error: null } : {}) });
  if (active && active.id !== ctx.runId && !page.nextCursor) ctx.attach(active);
}

function reconcileHistory(history: readonly ChatMessage[], current: readonly ChatMessage[]): ChatMessage[] {
  const byId = new Map(current.map(message => [message.id, message]));
  const replies = new Map(current.flatMap((message, index) => {
    const parent = current[index - 1];
    return message.role === "assistant" && parent?.role === "user" ? [[parent.id, message] as const] : [];
  }));
  return history.map((message, index) => {
    const previous = byId.get(message.id) ?? replies.get(history[index - 1]?.id ?? "");
    return keepLiveDetails(message, previous);
  });
}

function keepLiveDetails(message: ChatMessage, previous: ChatMessage | undefined): ChatMessage {
  if (previous?.role !== message.role) return message;
  if (message.role === "user") return { ...previous, text: message.text };
  const sameTools = previous.tools.length === message.tools.length
    && previous.tools.every((tool, i) => tool.id === message.tools[i]?.id && tool.status === message.tools[i]?.status);
  if (previous.text === message.text && sameTools) return previous;
  return { ...message, id: previous.id, createdAt: previous.createdAt };
}

interface ObserverOptions {
  readonly getState: () => ChatState;
  readonly set: (patch: Partial<ChatState>) => void;
  readonly runId: () => string | undefined;
  readonly isIdle: () => boolean;
  readonly clearNetworkError: () => void;
  readonly attach: (active: ActiveRun) => void;
}

/** Owns history and background follow-up updates for the currently open conversation. */
export class ConversationObserver {
  window: ConversationWindow;
  seenMessages: number | undefined;
  private watcher: AbortController | undefined;
  private polling: AbortSignal | undefined;
  private supportsFollowups = true;

  constructor(private readonly api: ViperClient, private readonly opts: ObserverOptions) {
    this.window = new ConversationWindow(api);
  }

  reset(): void {
    this.watcher?.abort();
    this.watcher = undefined;
    this.window = new ConversationWindow(this.api);
    this.seenMessages = undefined;
    this.supportsFollowups = true;
  }

  start(interval: number): void {
    if (interval <= 0 || this.watcher || this.opts.getState().conversationId === null) return;
    const controller = new AbortController();
    this.watcher = controller;
    watchIdle(controller.signal, interval, () => this.refresh(controller.signal));
  }

  async refresh(signal = this.watcher?.signal): Promise<void> {
    if (!signal || signal.aborted || this.polling === signal) return;
    this.polling = signal;
    try {
      await this.refreshFollowups();
      if (signal.aborted) return;
      const window = this.window;
      await pollForeignRun({ ...this.opts, api: this.api, signal, runId: this.opts.runId(), seenMessages: this.seenMessages,
        paged: (id, stillOpen) => window.changes(id, stillOpen), hasOlder: () => window.hasOlder,
        setSeenMessages: count => { this.seenMessages = count; } });
    } finally {
      if (this.polling === signal) this.polling = undefined;
    }
  }

  async loadOlder(beforeApply?: () => void): Promise<boolean> {
    const { conversationId } = this.opts.getState();
    const window = this.window;
    return conversationId !== null && window.older(conversationId,
      () => this.window === window ? this.opts.getState().messages : undefined,
      messages => {
        beforeApply?.();
        this.opts.set({ messages, hasOlderMessages: window.hasOlder });
      });
  }

  async restore(conversationId: string): Promise<Partial<ChatState>> {
    const window = this.window;
    const stillOpen = () => this.window === window && this.opts.getState().conversationId === conversationId;
    let page = await window.changes(conversationId, stillOpen);
    while (page?.nextCursor && stillOpen()) page = await window.changes(conversationId, stillOpen);
    if (page === null || !stillOpen()) return {};
    const saved = page ?? await this.api.conversation(conversationId);
    return { messages: reconcileHistory(messagesFromHistory(saved.messages), this.opts.getState().messages),
      hasOlderMessages: window.hasOlder };
  }

  async cancelFollowup(id: string): Promise<void> {
    if (typeof this.api.cancelFollowup !== "function") return;
    const followups = this.opts.getState().followups ?? [];
    this.opts.set({ followups: followups.filter(item => item.id !== id) });
    await this.api.cancelFollowup(id).catch(() => undefined);
    await this.refreshFollowups();
  }

  private async refreshFollowups(): Promise<void> {
    const { conversationId } = this.opts.getState();
    if (conversationId === null || !this.supportsFollowups) return;
    const window = this.window;
    const result = await fetchFollowupsList(this.api, conversationId);
    if (this.window !== window || this.opts.getState().conversationId !== conversationId) return;
    if (!result.ok) {
      if (result.unsupported) this.supportsFollowups = false;
      return;
    }
    this.opts.clearNetworkError();
    if (!sameFollowups(this.opts.getState().followups ?? [], result.followups)) this.opts.set({ followups: result.followups });
  }
}

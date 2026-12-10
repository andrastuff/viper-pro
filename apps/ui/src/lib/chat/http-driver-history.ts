import type { ViperClient } from "@/lib/viper/client";
import type { ConversationSnapshot } from "@/lib/viper/types";
import { handoffConversationTitle } from "./context-handoff";
import { chatError, messagesFromHistory } from "./http-mapping";
import { fetchFollowupsList, resolveForeignRunAction, sameFollowups, type ActiveRun } from "./http-driver-helpers";
import type { SessionHistory } from "./session-history";
import type { InputQueue } from "./steering";
import { beforeActiveTurn, withNote } from "./timeline";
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
}): Promise<boolean> {
  const id = ctx.getState().conversationId;
  if (id === null || !ctx.isIdle()) return true; // this tab is busy itself: stay on the base interval
  const stillOpen = () => !ctx.signal.aborted && ctx.getState().conversationId === id && ctx.isIdle();
  const paged = await ctx.paged(id, stillOpen);
  if (!stillOpen()) return true;
  if (paged !== undefined) {
    ctx.clearNetworkError();
    if (paged) applyConversationChanges(ctx, paged);
    return Boolean(paged); // null = server revision unchanged: lets the idle watch back off
  }
  const snapshot = await ctx.api.conversation(id);
  if (!stillOpen()) return true;
  ctx.clearNetworkError();
  applyLegacySnapshot(ctx, snapshot);
  return true;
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

function shouldKeepUnsavedLocal(current: ChatState, reconciled: readonly ChatMessage[], active: ActiveRun | undefined): boolean {
  if (current.status !== "failed" || active || reconciled.length >= current.messages.length) return false;
  return Boolean(current.messages.at(-1)?.id.startsWith("local-"));
}

function applyConversationChanges(
  ctx: Parameters<typeof pollForeignRun>[0], page: ConversationSnapshot,
): void {
  const current = ctx.getState();
  const reconciled = reconcileHistory(messagesFromHistory(page.messages), current.messages);
  const active = page.activeRun;
  const messages = shouldKeepUnsavedLocal(current, reconciled, active) ? current.messages : reconciled;
  const clearFailed = current.status === "failed" && !active && messages.length > current.messages.length;
  ctx.set({ messages, hasOlderMessages: ctx.hasOlder(), ...(clearFailed ? { status: "idle", error: null } : {}) });
  if (active && active.id !== ctx.runId && !page.nextCursor) ctx.attach(active);
}

function isMediaOnlyLocalUser(candidate: ChatMessage, serverText: string): boolean {
  if (candidate.text !== "" || !serverText.startsWith("[File lampiran")) return false;
  return Boolean(candidate.image ?? candidate.images?.length);
}

function matchLocalUser(message: ChatMessage, candidate: ChatMessage | undefined): ChatMessage | undefined {
  if (candidate?.role !== "user" || !candidate.id.startsWith("local-")) return undefined;
  if (candidate.text === message.text || isMediaOnlyLocalUser(candidate, message.text)) return candidate;
  return candidate.text !== "" && message.text.startsWith(`${candidate.text}\n`) ? candidate : undefined;
}

function reconcileHistory(history: readonly ChatMessage[], current: readonly ChatMessage[]): ChatMessage[] {
  const byId = new Map(current.map(message => [message.id, message]));
  const preludes = new Map(current.filter(message => message.askPreludeFor).map(message => [message.askPreludeFor, message]));
  const replies = assistantReplies(current);
  const resolved: ChatMessage[] = [];
  for (let index = 0; index < history.length; index += 1) {
    const message = history[index]!;
    const localUser = message.role === "user" ? matchLocalUser(message, current[index]) : undefined;
    const prevParentId = resolved[index - 1]?.id ?? history[index - 1]?.id ?? "";
    const previous = byId.get(message.id) ?? localUser ?? replyFor(message, prevParentId, replies);
    appendPrelude(resolved, preludes.get(message.id));
    resolved.push(keepLiveDetails(message, previous));
  }
  return resolved;
}

function appendPrelude(messages: ChatMessage[], prelude: ChatMessage | undefined): void {
  if (prelude && messages.at(-1)?.id !== prelude.id) messages.push(prelude);
}

function assistantReplies(current: readonly ChatMessage[]): Map<string, ChatMessage> {
  return new Map(current.flatMap((message, index) => {
    const parent = current[index - 1];
    return message.role === "assistant" && parent?.role === "user" ? [[parent.id, message] as const] : [];
  }));
}

function replyFor(message: ChatMessage, parentId: string, replies: ReadonlyMap<string, ChatMessage>): ChatMessage | undefined {
  return message.askRequest ? undefined : replies.get(parentId);
}

function keepLiveDetails(message: ChatMessage, previous: ChatMessage | undefined): ChatMessage {
  if (previous?.role !== message.role) return message;
  if (message.role === "user") return { ...previous, text: message.text };
  const sameTools = previous.tools.length === message.tools.length
    && previous.tools.every((tool, i) => tool.id === message.tools[i]?.id && tool.status === message.tools[i]?.status);
  if (previous.text === message.text && sameTools) return previous;
  const stable = { ...message, id: previous.id, createdAt: previous.createdAt };
  return previous.askPreludeFor && !message.text.startsWith(previous.text)
    ? withNote(stable, `draft-${previous.askPreludeFor}`, previous.text)
    : stable;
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

  /** Resolves true when something changed or may change soon (pending follow-ups), false when the chat was quiet. */
  async refresh(signal = this.watcher?.signal): Promise<boolean> {
    if (!signal || signal.aborted || this.polling === signal) return true;
    this.polling = signal;
    try {
      const followupsChanged = await this.refreshFollowups();
      if (signal.aborted) return true;
      const window = this.window;
      const changed = await pollForeignRun({ ...this.opts, api: this.api, signal, runId: this.opts.runId(), seenMessages: this.seenMessages,
        paged: (id, stillOpen) => window.changes(id, stillOpen), hasOlder: () => window.hasOlder,
        setSeenMessages: count => { this.seenMessages = count; } });
      // Keep the base cadence when a scheduled run is due.
      return [changed, followupsChanged, this.opts.getState().followups?.length].some(Boolean);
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

  async restore(conversationId: string, signal?: AbortSignal): Promise<Partial<ChatState>> {
    const window = this.window;
    const stillOpen = () => !signal?.aborted && this.window === window && this.opts.getState().conversationId === conversationId;
    let page = await window.changes(conversationId, stillOpen, signal);
    while (page?.nextCursor && stillOpen()) page = await window.changes(conversationId, stillOpen, signal);
    if (page === null || !stillOpen()) return {};
    const saved = page ?? await this.api.conversation(conversationId, signal);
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

  private async refreshFollowups(): Promise<boolean> {
    const { conversationId } = this.opts.getState();
    if (conversationId === null || !this.supportsFollowups) return false;
    const window = this.window;
    const result = await fetchFollowupsList(this.api, conversationId);
    if (this.window !== window || this.opts.getState().conversationId !== conversationId) return false;
    if (!result.ok) {
      if (result.unsupported) this.supportsFollowups = false;
      return false;
    }
    this.opts.clearNetworkError();
    if (sameFollowups(this.opts.getState().followups ?? [], result.followups)) return false;
    this.opts.set({ followups: result.followups });
    return true;
  }
}

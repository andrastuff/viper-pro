import type { ChatState } from "./state.js";
import type { TelegramEngineClient } from "./deps.js";

/** Runs the engine itself starts in a Telegram conversation (scheduled follow-ups) have no gateway follower. */
export const ADOPT_POLL_MS = 4_000;
const MAX_CATCH_UP = 50;

export interface Adopter {
  readonly client: TelegramEngineClient;
  readonly signal: AbortSignal;
  readonly chatIds: () => readonly number[];
  readonly paused: () => boolean;
  /** Registered groups and permitted private chats. */
  readonly eligible: (chatId: number) => boolean;
  /** Groups: a run the owner started in Web stays private, only scheduled runs are shown. */
  readonly scheduledOnly: (chatId: number) => boolean;
  readonly chat: (chatId: number) => ChatState | undefined;
  readonly followed: (runId: string) => boolean;
  readonly persist: () => Promise<void>;
  readonly log: (event: Record<string, unknown>) => void;
  readonly follow: (chatId: number, runId: string) => void;
}

async function adopt(host: Adopter, chatId: number) {
  if (!host.eligible(chatId)) return;
  const chat = host.chat(chatId);
  if (!chat?.conversationId || chat.activeRunId) return;
  const { conversationId, runCursor: cursor } = chat;
  const next = await host.client.discoverRun?.(conversationId, cursor, host.signal);
  if (!next || !stillDiscovering(host, chatId, chat, conversationId, cursor)) return;
  const hidden = host.scheduledOnly(chatId) && !next.scheduled;
  await acceptDiscovery(host, chatId, chat, next.position, next.runId, hidden);
}

function stillDiscovering(host: Adopter, chatId: number, chat: ChatState, conversationId: string, cursor: number | undefined) {
  return !host.signal.aborted && !host.paused() && host.eligible(chatId)
    && chat.conversationId === conversationId && chat.runCursor === cursor && !chat.activeRunId;
}

async function acceptDiscovery(host: Adopter, chatId: number, chat: ChatState, position: number, runId: string | undefined, hidden: boolean) {
  if (position <= (chat.runCursor ?? -1) || (runId && host.followed(runId))) return;
  if (!runId || hidden || chat.deliveredRunIds?.includes(runId)) return acknowledge(host, chat, position, runId);
  await followDiscoveredRun(host, chatId, chat, position, runId);
}

async function followDiscoveredRun(host: Adopter, chatId: number, chat: ChatState, position: number, runId: string) {
  const previous = { ...chat };
  chat.runCursor = position;
  chat.adoptedRunId = runId;
  chat.activeRunId = runId;
  chat.autoContinues = 0;
  delete chat.deliveredParts;
  delete chat.deliveredNoteSequence;
  delete chat.deliveredDocuments;
  try { await host.persist(); }
  catch (error) {
    if (chat.activeRunId === runId && chat.conversationId === previous.conversationId) restoreAdoption(chat, previous);
    throw error;
  }
  host.log({ event: "telegram_run_adopted", chatId, runId });
  host.follow(chatId, runId);
}

function restoreAdoption(chat: ChatState, previous: ChatState) {
  delete chat.activeRunId;
  delete chat.adoptedRunId;
  delete chat.runCursor;
  delete chat.autoContinues;
  Object.assign(chat, previous);
}

async function acknowledge(host: Adopter, chat: ChatState, position: number, runId?: string) {
  const previous = { ...chat };
  chat.runCursor = position;
  if (runId) chat.deliveredRunIds = chat.deliveredRunIds?.filter(id => id !== runId) ?? [];
  try { await host.persist(); }
  catch (error) {
    if (chat.conversationId === previous.conversationId && chat.runCursor === position) {
      delete chat.runCursor;
      Object.assign(chat, previous);
    }
    throw error;
  }
}

/** Runs started by this gateway can have a delivery receipt before the discovery cursor sees them. */
export function rememberRunDelivery(chat: ChatState, runId: string) {
  if (chat.adoptedRunId === runId) {
    delete chat.adoptedRunId;
    recordPendingDelivery(chat, runId);
    return;
  }
  if (!chat.deliveredRunIds?.includes(runId)) chat.deliveredRunIds = [...chat.deliveredRunIds ?? [], runId];
}

function recordPendingDelivery(chat: ChatState, runId: string) {
  const pending = chat.pendingStart;
  if (pending && !pending.deliveredRunIds?.includes(runId)) {
    chat.pendingStart = { ...pending, deliveredRunIds: [...pending.deliveredRunIds ?? [], runId] };
  }
}

export interface AdopterHandle { stop(): void; /** Looks for a run in one chat right now, past every run already dealt with, instead of at the next tick. */ check(chatId: number): Promise<void> }

export function startAdopter(host: Adopter, everyMs: number): AdopterHandle {
  let busy = false;
  const check = (chatId: number) => adopt(host, chatId).catch(() => {
    if (!host.signal.aborted) host.log({ event: "telegram_run_discovery_failed", chatId });
  });
  const tick = async () => {
    if (busy || host.signal.aborted || host.paused()) return;
    busy = true;
    try {
      for (const chatId of host.chatIds()) await check(chatId);
    } finally { busy = false; }
  };
  const timer = setInterval(() => { void tick(); }, everyMs);
  timer.unref();
  void tick();
  const catchUp = async (chatId: number) => {
    for (let step = 0; step < MAX_CATCH_UP; step++) {
      const before = host.chat(chatId)?.runCursor;
      await check(chatId);
      const chat = host.chat(chatId);
      if (!chat || chat.activeRunId || chat.runCursor === before) return;
    }
  };
  return { stop: () => clearInterval(timer), check: catchUp };
}

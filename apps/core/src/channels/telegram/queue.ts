import { EngineClientFailure } from "viper-engine";
import { coreInputNotice } from "./polling.js";
import type { ChatState, QueuedMessage } from "./state.js";

export const MAX_QUEUED = 10;
/** Pause between attempts while a run this gateway does not follow (e.g. started in Web) holds the conversation. */
const RETRY_MS = 2_000;

/** The Engine refuses a second run in a conversation that already has one. */
export function conversationBusy(error: unknown): boolean {
  return error instanceof EngineClientFailure && error.code === "INVALID_STATE";
}

export interface QueueHost {
  chat(chatId: number): ChatState;
  chatIds(): number[];
  /** No run, start, pause or shutdown stands in the way of this chat's next message. */
  ready(chatId: number): boolean;
  persist(): Promise<unknown>;
  say(chatId: number, text: string): Promise<void>;
  /** Starts the run; prepareTelegramRun removes the message from the queue in the same save that records the run. */
  start(chatId: number, message: QueuedMessage): Promise<void>;
  log(event: Record<string, unknown>): void;
}

/** Messages that arrive while Viper works wait here, in order, and survive a restart. */
export class TelegramQueue {
  private readonly retryAt = new Map<number, number>();

  constructor(private readonly host: QueueHost) {}

  has(chatId: number, updateId: number) { return Boolean(this.host.chat(chatId).queue?.some(item => item.updateId === updateId)); }

  async add(chatId: number, message: QueuedMessage) {
    const chat = this.host.chat(chatId), queued = chat.queue ?? [];
    if (queued.length >= MAX_QUEUED) {
      return this.host.say(chatId, `⚠️ Antrean penuh (${MAX_QUEUED} pesan). Pesan ini tidak disimpan; kirim lagi nanti.`);
    }
    chat.queue = [...queued, message];
    await this.host.persist();
    const why = Object.keys(chat.approvalCards ?? {}).length ? "🔐 Viper masih menunggu persetujuan pada kartu di atas." : "⏳ Viper sedang bekerja.";
    await this.host.say(chatId, `${why} Pesan ini masuk antrean ke-${chat.queue.length} dan dikerjakan setelahnya. /stop menghentikan pekerjaan dan mengosongkan antrean.`);
  }

  /** Forgets the waiting messages; the caller saves the state. */
  clear(chatId: number): number {
    const chat = this.host.chat(chatId), count = chat.queue?.length ?? 0;
    delete chat.queue;
    this.retryAt.delete(chatId);
    return count;
  }

  clearAll(): number { return this.host.chatIds().reduce((total, id) => total + this.clear(id), 0); }

  /** Starts the oldest waiting message when the chat is free. Never throws. */
  async drain(chatId: number): Promise<void> {
    const next = this.host.chat(chatId).queue?.[0];
    if (!next || !this.host.ready(chatId) || (this.retryAt.get(chatId) ?? 0) > Date.now()) return;
    try {
      await this.host.start(chatId, next);
      this.retryAt.delete(chatId);
    } catch (error) {
      this.retryAt.set(chatId, Date.now() + RETRY_MS);
      if (!conversationBusy(error)) await this.failed(chatId, next, error).catch(() => undefined);
    }
  }

  /** A permanent refusal drops the message and says so; anything else is retried. */
  private async failed(chatId: number, message: QueuedMessage, error: unknown) {
    this.host.log({ event: "telegram_queue_start_failed", chatId, error: error instanceof Error ? error.message.slice(0, 300) : "unknown error" });
    const notice = error instanceof EngineClientFailure ? coreInputNotice(error) : undefined;
    if (!notice) return;
    dropQueued(this.host.chat(chatId), message.key);
    await this.host.persist();
    const preview = message.text.replace(/\s+/g, " ").slice(0, 80).replace(/[\uD800-\uDBFF]$/u, "");
    await this.host.say(chatId, `${notice}\nPesan dari antrean ini dibuang: "${preview}"`);
  }
}

export function dropQueued(chat: ChatState, key: string) {
  const left = chat.queue?.filter(item => item.key !== key);
  if (left?.length) chat.queue = left;
  else delete chat.queue;
}

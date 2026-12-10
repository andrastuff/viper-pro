import { TelegramApiError, type TelegramPort } from "./api.js";
import type { ChatState } from "./state.js";

/** Cards stop accepting callbacks as soon as they are retired; removing the visible buttons can be retried. */
export class TelegramCardCleanup {
  private readonly inFlight = new Map<number, Promise<void>>();
  private retryAt = 0;

  constructor(private readonly api: TelegramPort, private readonly persist: () => Promise<void>) {}

  async retire(chatId: number, chat: ChatState, messageId: number | undefined, text: string) {
    if (messageId !== undefined) (chat.retiredCards ??= []).push({ messageId, text });
    await this.persist();
    await this.flush(chatId, chat);
  }

  flush(chatId: number, chat: ChatState): Promise<void> | undefined {
    if (!chat.retiredCards?.length || Date.now() < this.retryAt) return;
    const running = this.inFlight.get(chatId);
    if (running) return running;
    const task = this.drain(chatId, chat).finally(() => { this.inFlight.delete(chatId); });
    this.inFlight.set(chatId, task);
    return task;
  }

  async idle() { await Promise.allSettled(this.inFlight.values()); }

  private async drain(chatId: number, chat: ChatState) {
    const cards = chat.retiredCards;
    if (!cards) return;
    while (cards.length > 0) {
      const card = cards[0]!;
      try { await this.api.edit(chatId, card.messageId, card.text); }
      catch (error) {
        if (!alreadyClosed(error)) {
          this.retryAt = Date.now() + retryDelay(error);
          return;
        }
      }
      cards.shift();
      await this.persist().catch(() => undefined);
    }
  }
}

function alreadyClosed(error: unknown): boolean {
  return error instanceof TelegramApiError && error.status === 400 && /not modified|not found|can't be edited/i.test(error.message);
}

function retryDelay(error: unknown): number {
  const seconds = error instanceof TelegramApiError ? Number(error.retryAfter) : NaN;
  return Number.isFinite(seconds) && seconds > 0 ? Math.max(1_500, seconds * 1_000) : 1_500;
}

import { TelegramApiError, type TelegramPort } from "./api.js";
import type { ChatState } from "./state.js";
import { stopButton } from "./controls.js";

export interface ActivityOptions {
  readonly typingDelayMs?: number;
  readonly typingIntervalMs?: number;
  readonly statusDelayMs?: number;
  readonly statusUpdateMs?: number;
}

/** A private chat sees one transient status at most. A slow or refused Bot API call cannot pause the run watcher. */
export class TelegramActivity {
  private readonly abort = new AbortController();
  private readonly startedAt = Date.now();
  private typingTimer: ReturnType<typeof setTimeout> | undefined;
  private statusTimer: ReturnType<typeof setTimeout> | undefined;
  private statusWork: Promise<void> = Promise.resolve();
  private started = false;

  constructor(private readonly api: TelegramPort, private readonly chatId: number, private readonly chat: ChatState,
    private readonly persist: () => Promise<void>, private readonly options: ActivityOptions = {}) {}

  start() {
    if (this.started || this.abort.signal.aborted) return;
    this.started = true;
    if (this.api.typing) this.scheduleTyping(this.options.typingDelayMs ?? 300);
    this.scheduleStatus(this.chat.workingMessageId !== undefined ? 0 : this.options.statusDelayMs ?? 15_000);
  }

  stop(status: string): Promise<void> {
    this.abort.abort();
    clearTimeout(this.typingTimer);
    clearTimeout(this.statusTimer);
    return this.statusWork.then(() => this.clearStatus(status));
  }

  private scheduleTyping(ms: number) {
    if (this.abort.signal.aborted) return;
    this.typingTimer = setTimeout(() => {
      const signal = this.abort.signal;
      if (signal.aborted) return;
      void this.api.typing?.(this.chatId, signal).catch(() => undefined)
        .finally(() => this.scheduleTyping(this.options.typingIntervalMs ?? 3_000));
    }, ms);
    this.typingTimer.unref();
  }

  private scheduleStatus(ms: number) {
    if (this.abort.signal.aborted) return;
    this.statusTimer = setTimeout(() => {
      if (this.abort.signal.aborted) return;
      this.statusWork = this.status().catch(() => undefined)
        .finally(() => this.scheduleStatus(this.options.statusUpdateMs ?? 60_000));
    }, ms);
    this.statusTimer.unref();
  }

  private async status() {
    const elapsed = Math.floor((Date.now() - this.startedAt) / 1000);
    const duration = elapsed >= 60 ? `${Math.floor(elapsed / 60)} menit` : `${elapsed} detik`;
    const text = `⏳ Viper sedang bekerja · ${duration}`;
    const actions = stopButton(this.chat.activeRunId);
    const buttons = actions.length ? [actions] : undefined;
    const id = this.chat.workingMessageId;
    if (id !== undefined) {
      await this.api.edit(this.chatId, id, text, buttons).catch(async error => {
        if (!(error instanceof TelegramApiError) || error.status !== 400 || !/not found/i.test(error.message)) return;
        delete this.chat.workingMessageId;
        await this.persist();
      });
      return;
    }
    const sent = await this.api.send(this.chatId, text, buttons, { silent: true });
    this.chat.workingMessageId = sent.message_id;
    await this.persist();
  }

  private async clearStatus(status: string) {
    const id = this.chat.workingMessageId;
    if (id === undefined) return;
    try {
      if (this.api.remove) await this.api.remove(this.chatId, id);
      else await this.api.edit(this.chatId, id, status);
    } catch {
      try { await this.api.edit(this.chatId, id, status); }
      catch (error) { if (!(error instanceof TelegramApiError) || error.status !== 400) return; }
    }
    delete this.chat.workingMessageId;
    await this.persist();
  }
}

import { TelegramApiError, type TelegramPort } from "./api.js";
import { ActivityFeed } from "./activity-feed.js";
import type { LiveRunEvent } from "./live-events.js";
import type { ChatState } from "./state.js";
import { stopButton } from "./controls.js";

export interface ActivityOptions {
  readonly typingDelayMs?: number;
  readonly typingIntervalMs?: number;
  readonly statusDelayMs?: number;
  readonly statusUpdateMs?: number;
  /** Earliest status once tool steps or a plan are known, so short runs stay quiet. */
  readonly feedDelayMs?: number;
  /** Minimum gap between status edits (Telegram allows about one edit per second per chat). */
  readonly feedEditMs?: number;
}

/** A private chat sees one transient status at most. A slow or refused Bot API call cannot pause the run watcher. */
export class TelegramActivity {
  private readonly abort = new AbortController();
  private readonly startedAt = Date.now();
  private typingTimer: ReturnType<typeof setTimeout> | undefined;
  private statusTimer: ReturnType<typeof setTimeout> | undefined;
  private statusWork: Promise<void> = Promise.resolve();
  private statusDueAt = Number.POSITIVE_INFINITY;
  private statusBusy = false;
  private lastStatusAt = 0;
  private dirty = false;
  private readonly feed = new ActivityFeed();
  private started = false;

  constructor(private readonly api: TelegramPort, private readonly chatId: number, private readonly chat: ChatState,
    private readonly persist: () => Promise<void>, private readonly options: ActivityOptions = {}) {}

  start() {
    if (this.started || this.abort.signal.aborted) return;
    this.started = true;
    if (this.api.typing) this.scheduleTyping(this.options.typingDelayMs ?? 300);
    this.scheduleStatus(this.chat.workingMessageId !== undefined ? 0 : this.firstStatusMs());
  }

  private firstStatusMs() {
    const quiet = this.options.statusDelayMs ?? 15_000;
    if (!this.dirty) return quiet;
    return Math.min(quiet, Math.max(0, this.startedAt + (this.options.feedDelayMs ?? 4_000) - Date.now()));
  }

  stop(status: string): Promise<void> {
    this.abort.abort();
    clearTimeout(this.typingTimer);
    clearTimeout(this.statusTimer);
    return this.statusWork.then(() => this.clearStatus(status));
  }

  /** Live tool steps and plan updates refresh the status early, throttled; replays and no-op events change nothing. */
  observe(event: LiveRunEvent) {
    if (this.abort.signal.aborted || !this.feed.apply(event)) return;
    this.dirty = true;
    if (!this.started || this.statusBusy) return;
    const now = Date.now();
    const due = Math.max(this.startedAt + (this.options.feedDelayMs ?? 4_000), this.lastStatusAt + this.editGap(), now);
    if (due < this.statusDueAt) this.scheduleStatus(due - now);
  }

  private editGap() { return this.options.feedEditMs ?? 3_000; }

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
    clearTimeout(this.statusTimer);
    this.statusDueAt = Date.now() + ms;
    this.statusTimer = setTimeout(() => {
      this.statusDueAt = Number.POSITIVE_INFINITY;
      if (this.abort.signal.aborted) return;
      this.statusBusy = true;
      this.dirty = false;
      this.statusWork = this.status().catch(() => { this.dirty = true; }).finally(() => {
        this.statusBusy = false;
        this.lastStatusAt = Date.now();
        this.scheduleStatus(this.dirty ? this.editGap() : this.options.statusUpdateMs ?? 60_000);
      });
    }, ms);
    this.statusTimer.unref();
  }

  private duration() {
    const elapsed = Math.floor((Date.now() - this.startedAt) / 1000);
    return elapsed >= 60 ? `${Math.floor(elapsed / 60)} menit` : `${elapsed} detik`;
  }

  private async status() {
    const header = `⏳ Viper sedang bekerja · ${this.duration()}`;
    const text = this.feed.empty ? header : `${header}\n\n${this.feed.render()}`;
    const actions = stopButton(this.chat.activeRunId);
    const buttons = actions.length ? [actions] : undefined;
    const id = this.chat.workingMessageId;
    if (id !== undefined) {
      await this.api.edit(this.chatId, id, text, buttons).catch(async error => {
        if (error instanceof TelegramApiError && error.status === 400) {
          // "message is not modified" is harmless; a deleted status message is re-sent on the next tick.
          if (!/not found/i.test(error.message)) return;
          delete this.chat.workingMessageId;
          await this.persist();
          return;
        }
        // Transient (429/network): retry on the short edit gap instead of waiting for the slow heartbeat.
        this.dirty = true;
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
    if (this.feed.hasPlan && await this.freeze(id, status)) return;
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

  /** A run with a plan keeps its final checklist in the chat history instead of deleting the status. */
  private async freeze(id: number, status: string): Promise<boolean> {
    const text = `${status} · ${this.duration()}\n\n${this.feed.render()}`;
    try { await this.api.edit(this.chatId, id, text); }
    catch (error) {
      // "not modified" still leaves the checklist visible; anything else falls back to the old cleanup.
      if (!(error instanceof TelegramApiError) || error.status !== 400 || !/not modified/i.test(error.message)) return false;
    }
    delete this.chat.workingMessageId;
    await this.persist();
    return true;
  }
}

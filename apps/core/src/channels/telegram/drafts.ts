import { randomInt } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { TelegramApiError, type TelegramPort } from "./api.js";
import type { LiveTextChunk } from "./core-client.js";
import type { LiveRunEvent } from "./live-events.js";

type Wake = (sequence: number) => void;
type OnEvent = (event: LiveRunEvent) => void;
type Source = (runId: string, signal: AbortSignal, onWake: Wake, onEvent: OnEvent) => AsyncIterable<LiveTextChunk>;
const INTERVAL_MS = 650;
const MAX_DRAFT = 4000;

/** Live text is provisional per model call and never used to reconstruct the durable answer. */
export class TelegramDraft {
  private readonly controller = new AbortController();
  private readonly signal: AbortSignal;
  private readonly draftId = randomInt(1, 2_147_483_647);
  private callId: string | undefined;
  private text = "";
  private sent = "";
  private timer: ReturnType<typeof setTimeout> | undefined;
  private pending = Promise.resolve();
  private draftEnabled: boolean;

  constructor(private readonly api: TelegramPort, private readonly chatId: number, runId: string, parent: AbortSignal,
    source: Source | undefined, onWake: Wake, onEvent: OnEvent = () => {}) {
    this.signal = AbortSignal.any([parent, this.controller.signal]);
    // Draft streaming (Telegram sendMessageDraft) echoed raw Markdown and, on some clients, lingered as a
    // second message beside the pretty note/answer delivered afterwards. Typing, the status feed and interim
    // notes already give live feedback, so drafts stay off; read() below still runs the SSE loop that drives
    // status, interim notes and approval wake-ups.
    this.draftEnabled = false;
    if (source) void this.read(source, runId, onWake, onEvent);
  }

  async stop() {
    this.controller.abort();
    clearTimeout(this.timer);
    // A lost SSE connection must never hold up the durable answer or gateway shutdown.
    await Promise.race([this.pending, delay(1_000, undefined, { ref: false })]);
  }

  private async read(source: Source, runId: string, onWake: Wake, onEvent: OnEvent) {
    while (!this.signal.aborted) {
      try {
        for await (const chunk of source(runId, this.signal, onWake, onEvent)) {
          if (this.signal.aborted) return;
          if (this.draftEnabled) this.append(chunk);
        }
      } catch { /* SSE is optional. The observed run still delivers its durable result. */ }
      await delay(1500, undefined, { signal: this.signal }).catch(() => undefined);
    }
  }

  private append({ modelCallId, delta }: LiveTextChunk) {
    if (this.callId !== modelCallId) { this.callId = modelCallId; this.text = ""; }
    if (!delta || this.text.length >= MAX_DRAFT) return;
    this.text = (this.text + delta).slice(0, MAX_DRAFT).replace(/[\uD800-\uDBFF]$/u, "");
    this.schedule();
  }

  private schedule() {
    if (this.timer || this.signal.aborted || !this.draftEnabled) return;
    this.timer = setTimeout(() => {
      this.pending = this.flush().finally(() => {
        this.timer = undefined;
        if (this.text !== this.sent) this.schedule();
      });
    }, INTERVAL_MS);
    this.timer.unref();
  }

  private async flush() {
    const text = this.text;
    if (this.signal.aborted || !text.trim() || text === this.sent) { this.sent = text; return; }
    this.sent = text;
    try { await this.api.draft?.(this.chatId, this.draftId, text, this.signal); }
    catch (error) {
      if (error instanceof TelegramApiError && error.status === 400) this.draftEnabled = false;
    }
  }
}

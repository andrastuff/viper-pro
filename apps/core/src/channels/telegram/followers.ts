import type { TelegramApprovals } from "./approvals.js";
import { cancelTelegramRun } from "./cancel-run.js";
import { deliverRun, UndeliverableAnswer } from "./delivery.js";
import type { GatewayDeps } from "./deps.js";
import type { TelegramQuestions } from "./questions.js";
import type { ChatState } from "./state.js";

const MAX_FOLLOW_FAILURES = 10;
interface Follower { readonly stop: AbortController; readonly task: Promise<void> }

export interface FollowHost {
  readonly deps: GatewayDeps;
  readonly approvals: TelegramApprovals;
  readonly questions: TelegramQuestions;
  readonly lifetime: AbortSignal;
  /** Replaced on every resume, so it is read again for each follower. */
  work(): AbortSignal;
  paused(): boolean;
  chat(chatId: number): ChatState;
  isGroup(chatId: number): boolean;
  persist(): Promise<void>;
  say(chatId: number, text: string): Promise<void>;
  log(event: Record<string, unknown>): void;
  start(chatId: number, text: string, key: string, autoContinues: number): Promise<void>;
  /** The chat may be free again: reopen the group and start what is queued. */
  settled(chatId: number): Promise<unknown>;
  markDelivered(chatId: number, runId: string): void;
}

/** Follows each active run until its answer is delivered, and cancels it on request. */
export class RunFollowers {
  private readonly followers = new Map<string, Follower>();
  private readonly cancelling = new Set<string>();
  private readonly notified = new Set<string>();
  /** Consecutive failed follow attempts per run; reconcile() retries on every poll, so without a cap a bug retries forever. */
  private readonly followFailures = new Map<string, number>();

  constructor(private readonly host: FollowHost) {}

  has(runId: string) { return this.followers.has(runId); }

  async idle() { while (this.followers.size) await Promise.allSettled([...this.followers.values()].map(follower => follower.task)); }

  follow(chatId: number, runId: string, showActivity = false) {
    const { host } = this;
    if (host.paused() || host.lifetime.aborted || this.followers.has(runId) || this.cancelling.has(runId)) return;
    const stop = new AbortController();
    const signal = AbortSignal.any([host.work(), host.lifetime, stop.signal]);
    const task = deliverRun({ ...host.deps, chat: host.chat(chatId), chatId, group: host.isGroup(chatId), runId, signal, showActivity, approvals: host.approvals, questions: host.questions,
      persist: () => host.persist(), notify: text => this.notifyOnce(chatId, runId, text),
      forgetNotice: () => this.notified.delete(runId), startNext: (text, key, count) => host.start(chatId, text, key, count),
      markDelivered: () => host.markDelivered(chatId, runId) })
      .then(() => { this.followFailures.delete(runId); })
      .catch(error => this.followFailed(chatId, runId, signal, error))
      .finally(() => { this.followers.delete(runId); return host.settled(chatId); });
    this.followers.set(runId, { stop, task });
  }

  resume(chatId: number, runId: string) {
    const prior = this.followers.get(runId);
    if (!prior) return this.follow(chatId, runId);
    void prior.task.then(() => { if (this.host.chat(chatId).activeRunId === runId) this.follow(chatId, runId); });
  }

  async cancel(chatId: number, expectedRunId?: string): Promise<"cancelled" | "finished" | undefined> {
    const chat = this.host.chat(chatId), runId = chat.activeRunId;
    if (!runId || (expectedRunId && runId !== expectedRunId) || this.cancelling.has(runId)) return undefined;
    this.cancelling.add(runId);
    this.followers.get(runId)?.stop.abort();
    try { return await this.cancelRun(chatId, chat, runId); }
    finally { this.cancelling.delete(runId); if (chat.activeRunId === runId) this.resume(chatId, runId); }
  }

  private async followFailed(chatId: number, runId: string, signal: AbortSignal, error: unknown) {
    if (signal.aborted) return;
    const { host } = this;
    host.log({ event: "telegram_follow_failed", runId, error: errorMessage(error) });
    // A permanent rejection has already cleared the chat and will not be retried; say so instead of "trying again".
    if (error instanceof UndeliverableAnswer) {
      await this.notifyOnce(chatId, runId, `⚠️ Hasil run tidak bisa dikirim ke Telegram: ${error.message}\nBuka Web UI untuk melihat jawabannya.`);
      return;
    }
    const failures = (this.followFailures.get(runId) ?? 0) + 1;
    this.followFailures.set(runId, failures);
    if (failures >= MAX_FOLLOW_FAILURES) {
      // Give up: keeping activeRunId would answer every new message with "Viper sedang bekerja" forever.
      host.log({ event: "telegram_follow_given_up", runId, failures });
      this.followFailures.delete(runId);
      await this.clearRun(chatId, host.chat(chatId), runId).catch(() => undefined);
      await host.say(chatId, `⚠️ Hasil run tidak bisa diambil setelah ${failures} percobaan. Chat dibebaskan; buka Web UI untuk melihat jawabannya.`).catch(() => undefined);
      return;
    }
    await this.notifyOnce(chatId, runId, "⚠️ Gagal mengambil hasil dari Viper. Telegram akan mencoba lagi.");
  }

  private async notifyOnce(chatId: number, runId: string, text: string) {
    if (this.notified.has(runId)) return;
    this.notified.add(runId);
    await this.host.say(chatId, text).catch(() => { this.notified.delete(runId); });
  }

  private cancelRun(chatId: number, chat: ChatState, runId: string) {
    return cancelTelegramRun(this.host.deps.client, runId, async () => {
      await this.followers.get(runId)?.task;
      await this.clearRun(chatId, chat, runId);
    }, error => this.host.log({ event: "telegram_cancel_failed", runId, error: errorMessage(error) }))
      .then(async result => {
        // The run is over but its delivery already failed: "the result will still be sent" is false, so /stop frees the chat.
        if (result === "finished" && this.followFailures.has(runId)) {
          this.followFailures.delete(runId);
          await this.clearRun(chatId, chat, runId);
        }
        return result;
      });
  }

  private async clearRun(chatId: number, chat: ChatState, runId: string) {
    if (chat.activeRunId !== runId) return;
    const { host } = this;
    host.markDelivered(chatId, runId); delete chat.activeRunId;
    delete chat.deliveredParts; delete chat.deliveredNoteSequence; delete chat.deliveredDocuments; this.notified.delete(runId);
    await host.questions.close(chatId, chat, "⏹ Pekerjaan dibatalkan.");
    await host.approvals.closeCards(chatId, chat, "⏹ Pekerjaan dibatalkan.");
    await host.persist();
  }
}

export function errorMessage(error: unknown) { return error instanceof Error ? error.message.slice(0, 300) : "unknown error"; }

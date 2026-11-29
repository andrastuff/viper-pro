import { isViperApiError, type EventStreamItem, type ViperClient } from "@/lib/viper/client";
import type { ApprovalView, ConversationSnapshot, DurableEvent, RunSnapshot } from "@/lib/viper/types";
import { handoffConversationTitle } from "./context-handoff";
import { approvalFrom, chatError, endError, isTerminalStatus, messagesFromHistory, resolveStreamDelay, TerminalAnswer } from "./http-mapping";
import type { HttpDriverOptions } from "./http-driver-options";
import { ClientToolRunner, withClientActivity } from "./client-tool-runner";
import { SessionHistory } from "./session-history";
import { ApprovalQueue, isStaleDecision, TOOL_OUTCOME } from "./pending-approvals";
import { AssistantStream } from "./assistant-stream";
import { InputQueue, steerRun } from "./steering";
import { waitForBackendReady, withReconnect } from "./resilience";
import { beforeActiveTurn, hasContent } from "./timeline";
import { watchRun, type RunWatchHooks } from "./run-watcher";
import { watchIdle } from "./idle-watch";
import { isAlwaysAllowEnabled } from "../prefs";
import { BUSY_STATUSES, EMPTY_CHAT, type ApprovalDecision, type ChatDriver, type ChatError, type ConversationSummary, type RunStatus, type SendOptions } from "./types";
export type { HttpDriverOptions } from "./http-driver-options";
type ActiveRun = NonNullable<ConversationSnapshot["activeRun"]>;

type FollowupKey = { readonly id: string; readonly phase?: string };

function sameFollowups(before: readonly FollowupKey[], after: readonly FollowupKey[]): boolean {
  return before.length === after.length && before.every((item, index) => item.id === after[index]?.id && item.phase === after[index]?.phase);
}

function isBlankSend(text: string, options: SendOptions): boolean {
  return text.trim() === "" && !options.image && !options.images?.length;
}

function isRunConflict(error: unknown): boolean {
  return isViperApiError(error) && error.code === "INVALID_STATE";
}

/** ChatDriver over HTTP/SSE: durable replay, live deltas, client tools, queued approvals, steering and a message queue. */
export class HttpChatDriver extends AssistantStream implements ChatDriver {
  private run: { id: string; revision: number; cursor: string | undefined; lastSequence: number } | null = null;
  private watcher: AbortController | null = null;
  private openGeneration = 0;
  private recoveryWatcher: AbortController | null = null;
  private autoResumedKey: string | null = null;
  private readonly readyPollMs: number;
  private readonly idlePollMs: number;
  private idleWatcher: AbortController | null = null;
  /** Persisted messages of the open conversation at the last idle check; undefined = take the next check as baseline. */
  private seenMessages: number | undefined;
  /** false once the host answered 404 for /api/pro/followups (older host): stop asking. */
  private followupsSupported = true;
  private readonly approvals = new ApprovalQueue();
  private readonly answer = new TerminalAnswer();
  private readonly history: SessionHistory;
  private readonly delays: readonly number[];
  private readonly getContext: () => Readonly<Record<string, unknown>>;
  private readonly clientTools?: ClientToolRunner;
  private readonly queue: InputQueue;
  private lastOptions: SendOptions = {};

  constructor(private readonly api: ViperClient, options: HttpDriverOptions = {}) {
    super(options.newId ?? (() => crypto.randomUUID()), resolveStreamDelay(options.streamDelayMs));
    this.delays = options.reconnectDelaysMs ?? [500, 1000, 2000, 4000, 8000];
    this.readyPollMs = options.readyPollMs ?? 2_000;
    this.idlePollMs = options.idlePollMs ?? 0; // opt-in: the app turns it on (use-chat.tsx); tests and embeds stay timer-free
    this.getContext = options.getContext ?? (() => ({}));
    this.history = new SessionHistory(api);
    this.queue = new InputQueue(this.newId);
    if (options.clientTools) this.clientTools = new ClientToolRunner(api, options.clientTools, (id, name, status) => this.updateAssistant((m) => withClientActivity(m, id, name, status)));
  }

  async retry(): Promise<void> {
    if (BUSY_STATUSES.includes(this.getState().status)) return;
    this.cancelRecovery();
    const text = this.takeLastUserMessage();
    if (text === null) return;
    const current = this.getState().messages;
    if (current.at(-1)?.role === "assistant") this.set({ messages: current.slice(0, -1) });
    this.set({ error: null, status: "running", connection: "online" });
    try {
      await this.startRun(text, this.lastOptions);
    } catch (error) {
      await this.recoverStartError(error);
    }
  }

  /** A start rejected because a run is already active attaches to it; any other error ends the turn as failed. */
  private async recoverStartError(error: unknown): Promise<void> {
    if (isRunConflict(error) && (await this.attachToActiveRun())) return;
    this.finish("failed", chatError(error));
  }

  async send(text: string, options: SendOptions = {}): Promise<void> {
    this.lastOptions = options;
    if (BUSY_STATUSES.includes(this.getState().status) || isBlankSend(text, options)) return;
    this.cancelRecovery();
    this.autoResumedKey = null;
    this.set({ error: null, status: "running", connection: "online" });
    this.appendUser(text, options.image, options.images);
    try {
      await this.startRun(text, options);
    } catch (error) {
      await this.recoverStartError(error);
    }
  }

  /** Mid-run message: steered into the run when the host supports it, otherwise queued for after the run. */
  async steer(text: string, options: SendOptions = this.lastOptions): Promise<void> {
    const value = text.trim();
    const status = this.getState().status;
    if (value === "") return;
    if (status === "waiting_for_input") return this.answerInput(value);
    if (!BUSY_STATUSES.includes(status)) return this.send(value, options);
    const run = this.run;
    if (run && status !== "waiting_for_approval" && this.getState().canSteer !== false && (await this.trySteer(run.id, value))) return;
    this.set({ queued: this.queue.add(value) });
  }

  removeQueued(id: string): void { this.set({ queued: this.queue.remove(id) }); }

  async sendQueuedNow(id?: string): Promise<void> {
    const queued = this.getState().queued ?? [];
    if (queued.length === 0) return;
    let textToSend: string | null = null;
    if (id) {
      const target = queued.find((q) => q.id === id);
      if (target) {
        textToSend = target.text;
        this.set({ queued: this.queue.remove(id) });
      }
    } else {
      textToSend = this.queue.take();
      this.set({ queued: [] });
    }
    if (textToSend) {
      await this.send(textToSend, this.lastOptions);
    }
  }

  async decideApproval(decision: ApprovalDecision): Promise<void> {
    const taken = this.getState().status === "waiting_for_approval" ? this.approvals.take() : null;
    if (taken === null) return;
    if (taken.next) this.awaitApproval(taken.next); else this.set({ approval: null, status: "running" });
    const { approvalId, revision, proposal } = taken.decided;
    try {
      await withReconnect(() => this.api.decideApproval(approvalId, revision, proposal, decision), this.connectionHook, this.delays);
      if (this.watcher === null && this.run) this.follow(this.run.id, this.run.revision);
    } catch (error) {
      // Approval no longer open (used, expired, superseded): not a failed run; show what really waits now.
      const run = this.run;
      if (!isStaleDecision(error) || !run) return this.finish("failed", chatError(error));
      await withReconnect(() => this.resync(run.id), this.connectionHook, this.delays).then((over) => {
        if (!over && this.watcher === null) this.follow(run.id, run.revision);
      }, (resyncError: unknown) => this.finish("failed", chatError(resyncError)));
    }
  }

  async answerInput(text: string): Promise<void> {
    const run = this.run;
    if (run === null || this.getState().status !== "waiting_for_input" || text.trim() === "") return;
    const inputId = `input-${this.newId()}`;
    this.appendUser(text);
    this.set({ input: null, status: "running" });
    this.beginAssistant();
    try {
      await withReconnect(() => this.api.submitInput(run.id, inputId, run.revision, text), this.connectionHook, this.delays);
      if (this.watcher === null) this.follow(run.id, run.revision);
    } catch (error) { this.finish("failed", chatError(error)); }
  }

  async stop(): Promise<void> {
    if (this.recoveryWatcher) {
      this.cancelRecovery();
      this.set({ connection: "online" });
      return;
    }
    if (this.run === null || !BUSY_STATUSES.includes(this.getState().status)) return;
    try {
      await this.api.cancel(this.run.id); // run.cancelled arrives on the event stream
    } catch (error) { this.finish("failed", chatError(error)); }
  }

  async open(conversationId: string): Promise<void> {
    this.detach();
    const generation = this.openGeneration;
    this.replace({ ...EMPTY_CHAT, conversationId, queued: this.queue.load(conversationId) });
    try {
      const snapshot = await this.api.conversation(conversationId);
      if (generation !== this.openGeneration) return;
      this.history.remember(conversationId, handoffConversationTitle(snapshot.title ?? "Percakapan"), snapshot.updatedAt);
      const messages = messagesFromHistory(snapshot.messages);
      // The active run's own steps are replayed from its events (with timings), so they are not shown twice.
      this.set({ messages: snapshot.activeRun ? beforeActiveTurn(messages, snapshot.activeRun.firstMessageId) : messages });
      this.seenMessages = snapshot.activeRun ? undefined : snapshot.messages.length;
      if (snapshot.activeRun) this.attach(snapshot.activeRun);
    } catch (error) {
      if (generation !== this.openGeneration) return;
      this.set({ error: chatError(error) });
    }
    this.ensureIdleWatch();
  }

  /** Notices runs this browser did not start (scheduled follow-ups, another tab) while the open conversation is idle. */
  private ensureIdleWatch(): void {
    if (this.idlePollMs <= 0 || this.idleWatcher || this.getState().conversationId === null) return;
    const controller = new AbortController();
    this.idleWatcher = controller;
    watchIdle(controller.signal, this.idlePollMs, async () => {
      await this.refreshFollowups();
      await this.checkForeignRun(controller.signal);
    });
  }

  /** Waiting/running follow-ups of the open conversation, for the spinner cards. Also while a run is busy (it may have just scheduled one). */
  private async refreshFollowups(): Promise<void> {
    const id = this.getState().conversationId;
    const list = (this.api as Partial<Pick<ViperClient, "followups">>).followups;
    if (id === null || !this.followupsSupported || typeof list !== "function") return;
    await this.loadFollowups(id, list);
  }

  private async loadFollowups(id: string, list: NonNullable<Partial<Pick<ViperClient, "followups">>["followups"]>): Promise<void> {
    try {
      const { followups } = await list(id);
      if (this.getState().conversationId !== id) return;
      this.clearNetworkError();
      const before = this.getState().followups ?? [];
      if (!sameFollowups(before, followups)) this.set({ followups });
    } catch (error) {
      if (isViperApiError(error) && error.status === 404) this.followupsSupported = false;
    }
  }

  async cancelFollowup(id: string): Promise<void> {
    const cancel = (this.api as Partial<Pick<ViperClient, "cancelFollowup">>).cancelFollowup;
    if (typeof cancel !== "function") return;
    this.set({ followups: (this.getState().followups ?? []).filter((item) => item.id !== id) });
    await cancel(id).catch(() => undefined);
    await this.refreshFollowups();
  }

  private async checkForeignRun(signal: AbortSignal): Promise<void> {
    const id = this.getState().conversationId;
    const idle = () => !BUSY_STATUSES.includes(this.getState().status) && this.recoveryWatcher === null;
    if (id === null || !idle()) return;
    const snapshot = await this.api.conversation(id);
    if (signal.aborted || this.getState().conversationId !== id || !idle()) return; // the user acted meanwhile: their run wins
    this.clearNetworkError();
    this.applyIdleSnapshot(snapshot);
  }

  private applyIdleSnapshot(snapshot: ConversationSnapshot): void {
    const active = snapshot.activeRun;
    if (active) {
      if (active.id === this.run?.id) return;
      this.seenMessages = undefined;
      this.set({ messages: beforeActiveTurn(messagesFromHistory(snapshot.messages), active.firstMessageId), error: null });
      this.attach(active); // replays the run's events from its start, then follows it live
      return;
    }
    // A short run that started and ended between two checks: show what it added.
    if (!active && this.seenMessages !== undefined && snapshot.messages.length !== this.seenMessages) {
      this.set({
        messages: messagesFromHistory(snapshot.messages),
        error: null,
        ...(this.getState().status === "failed" ? { status: "idle" } : {}),
      });
    }
    this.seenMessages = snapshot.messages.length;
  }

  reset(): void { this.detach(); this.replace({ ...EMPTY_CHAT, queued: this.queue.load(null) }); }
  /** The user's history from the engine (newest first); this session's list if the host cannot list (older engine). */
  listConversations(): Promise<readonly ConversationSummary[]> { return this.history.list(); }

  async renameConversation(id: string, title: string): Promise<void> { const error = await this.history.rename(id, title); if (error) this.set({ error }); }

  async deleteConversation(conversationId: string): Promise<void> {
    const error = await this.history.delete(conversationId); if (error) return this.set({ error });
    if (this.getState().conversationId === conversationId) this.reset();
  }

  async clearAllConversations(): Promise<void> {
    const { deleted, error } = await this.history.deleteAll();
    const current = this.getState().conversationId;
    if (current === null || deleted.includes(current)) this.reset();
    if (error) this.set({ error });
  }

  /** Rides out a backend restart/outage: retries keep one idempotency key, so a run is never started twice. */
  private async startRun(text: string, options: SendOptions): Promise<void> {
    const existing = this.getState().conversationId; const key = `run-${this.newId()}`; const on = this.connectionHook;
    const title = handoffConversationTitle(text);
    const conversationId = existing ?? (await withReconnect(() => this.api.createConversation(title), on)).conversationId;
    this.set({ conversationId });
    this.queue.adopt(conversationId);
    this.history.remember(conversationId, title, Date.now(), existing === null);
    const accepted = await withReconnect(() => this.api.startRun(conversationId, text, key, this.getContext(),
      { ...(options.effort ? { effort: options.effort } : {}), ...(options.delegation ? { delegation: options.delegation } : {}), clientTools: this.clientTools?.names ?? [],
        ...(options.image ? { image: options.image } : {}), ...(options.images ? { images: options.images } : {}) }), on);
    this.beginAssistant();
    this.follow(accepted.runId, accepted.revision);
  }

  private appendUser(text: string, image?: { data: string; mimeType: string; name?: string }, images?: readonly { data: string; mimeType: string; name?: string }[]): void {
    const first = image ?? images?.[0];
    this.appendMessage({ id: `local-${this.newId()}`, role: "user", text, streaming: false, tools: [], createdAt: Date.now(), ...(first ? { image: first } : {}), ...(images && images.length > 1 ? { images } : {}) });
  }

  /** Steering accepted shows as "sent" until the run reads it (AssistantStream.userTurn); refused = false (queue it). */
  private async trySteer(runId: string, text: string): Promise<boolean> {
    const result = await steerRun(this.api, runId, `steer-${this.newId()}`, text);
    if (result.ok) this.set({ canSteer: true, steering: [...(this.getState().steering ?? []), result.item] });
    else if (result.unsupported) this.set({ canSteer: false });
    return result.ok;
  }

  private readonly connectionHook = (on: boolean) => this.set({ connection: on ? "reconnecting" : "online" });

  private async attachToActiveRun(): Promise<boolean> {
    const id = this.getState().conversationId;
    const active = id ? await this.api.conversation(id).then((snapshot) => snapshot.activeRun, () => undefined) : undefined;
    if (active) this.attach(active);
    return active !== undefined;
  }

  private attach(active: ActiveRun): void {
    const waiting = active.status === "waiting_for_approval" || active.status === "waiting_for_input";
    this.set({ status: waiting ? active.status : "running" });
    this.beginAssistant();
    this.follow(active.id, active.revision);
  }

  private follow(runId: string, revision: number): void {
    this.watcher?.abort();
    if (this.run?.id !== runId) { this.run = { id: runId, revision, cursor: undefined, lastSequence: 0 }; this.answer.reset(); }
    const controller = new AbortController();
    this.watcher = controller;
    void watchRun(runId, controller.signal, this.watchHooks).finally(() => { if (this.watcher === controller) this.watcher = null; });
  }
  private get watchHooks(): RunWatchHooks {
    return { events: this.api.events, delays: this.delays, cursor: () => this.run?.cursor, onItem: (item) => this.onStreamItem(item),
      isOver: () => isTerminalStatus(this.getState().status), resync: (runId) => this.resync(runId), fail: (error) => this.finish("failed", error),
      reconnecting: this.connectionHook };
  }

  /** Live deltas and client-tool requests are provisional (no cursor, never progress); durable events apply once. */
  private onStreamItem(item: EventStreamItem): boolean {
    if ("open" in item) return false;
    if (item.delta) { if (this.run?.id === item.delta.runId) this.applyDelta(item.delta); return false; }
    if (item.clientRequest) { this.clientTools?.handle(item.clientRequest); return false; }
    if (this.run && item.cursor) this.run.cursor = item.cursor;
    return this.accept(item.event);
  }

  /** Applies an event once (by sequence). Returns true when it was new. */
  private accept(event: DurableEvent): boolean {
    if (this.run === null || event.runId !== this.run.id || event.sequence <= this.run.lastSequence) return false;
    this.run.lastSequence = event.sequence;
    if (typeof event.payload.revision === "number") this.run.revision = event.payload.revision;
    const handler = this.handlers[event.type];
    if (handler) handler(event);
    else { this.applyActivity(event); this.settleApproval(event); }
    this.answer.observe(event);
    return true;
  }
  private readonly handlers: Readonly<Record<string, (event: DurableEvent) => void>> = {
    "run.started": (e) => { this.applyActivity(e); this.set({ status: "running" }); },
    "approval.required": (e) => this.awaitApproval(e.payload.approval as ApprovalView),
    "run.input_required": (e) => this.set({ status: "waiting_for_input", input: { question: String(e.payload.question ?? "") } }),
    "run.completed": (e) => this.finish("completed", null, e.occurredAt),
    "run.partial": (e) => this.finish("partial", endError(this.answer.endedWith(e), e.payload.reason), e.occurredAt),
    "run.failed": (e) => this.finish("failed", endError(this.answer.endedWith(e), e.payload.reason), e.occurredAt),
    "run.cancelled": (e) => this.finish("cancelled", null, e.occurredAt),
  };

  /** A tool event means its approval was decided (also when replayed after a reload): it must not show again. */
  private settleApproval(event: DurableEvent): void {
    const next = event.toolCallId && TOOL_OUTCOME.test(event.type) ? this.approvals.settle(event.toolCallId) : undefined;
    if (next) this.awaitApproval(next); else if (next === null && this.getState().status === "waiting_for_approval") this.set({ approval: null, status: "running" });
  }
  private awaitApproval(view: ApprovalView): void {
    const current = this.approvals.offer(view); // null: already answered here, or no longer open
    if (current === null) return;
    if (isAlwaysAllowEnabled()) {
      // decideApproval only takes an approval while waiting for one; no card is shown.
      this.set({ status: "waiting_for_approval", approval: null });
      void this.decideApproval("accept");
      return;
    }
    this.updateAssistant((m) => ({ ...m, streaming: false }));
    this.set({ status: "waiting_for_approval", approval: approvalFrom(current) });
  }

  /** Snapshot after a gap/expired cursor or an early end of stream. Returns true when the run is over. */
  private async resync(runId: string): Promise<boolean> {
    const snapshot: RunSnapshot = await this.api.run(runId);
    if (this.run) Object.assign(this.run, { revision: snapshot.revision, cursor: snapshot.eventCursor ?? this.run.cursor });
    this.applyPending(snapshot);
    if (!isTerminalStatus(snapshot.status)) return false;
    const history = await this.api.conversation(snapshot.conversationId);
    this.set({ messages: messagesFromHistory(history.messages) });
    const status = snapshot.status as RunStatus;
    const fallbackReason = status === "failed" ? "MODEL_FAILURE" : undefined;
    this.finish(status, status === "failed" || status === "partial" ? endError(snapshot.finalMessage?.id, fallbackReason) : null);
    return true;
  }
  private applyPending(snapshot: RunSnapshot): void {
    const next = this.approvals.sync(snapshot);
    if (next) this.awaitApproval(next); else if (snapshot.status === "waiting_for_approval") this.set({ approval: null });
    if (snapshot.status === "waiting_for_input") this.set({ status: "waiting_for_input", input: { question: snapshot.inputQuestion ?? "" } });
  }
  private finish(status: RunStatus, error: ChatError | null = null, at?: number): void {
    this.approvals.reset();
    this.endAssistant(at);
    const messages = this.getState().messages.filter((m) => hasContent(m) || this.typewriter.isRevealing(m.id));
    this.set({ status, error, approval: null, input: null, messages });
    this.history.settled(this.getState().conversationId, status);
    this.requeueUnread();
    this.sendQueuedAfter(status);
    if (status === "failed" && error?.kind === "network") this.scheduleAutoResumeOnReady();
    // Baseline right away, before a follow-up scheduled by this run can start (the server waits for the run to end, then up to 5 s).
    this.seenMessages = undefined;
    this.ensureIdleWatch();
    const watcher = this.idleWatcher;
    if (watcher) void this.refreshFollowups().then(() => this.checkForeignRun(watcher.signal)).catch(() => undefined);
  }

  private cancelRecovery(): void {
    this.recoveryWatcher?.abort();
    this.recoveryWatcher = null;
  }

  private scheduleAutoResumeOnReady(): void {
    const checkReady = this.api.ready;
    if (typeof checkReady !== "function") return;
    const lastUser = this.getState().messages.findLast((m) => m.role === "user");
    if (!lastUser) return;
    const turnKey = `${this.getState().conversationId ?? "new"}:${lastUser.id}`;
    if (this.autoResumedKey === turnKey) return;
    this.autoResumedKey = turnKey;

    this.cancelRecovery();
    const controller = new AbortController();
    this.recoveryWatcher = controller;
    this.set({ connection: "reconnecting" });

    void waitForBackendReady((sig) => checkReady(sig), controller.signal, this.readyPollMs).then(async (isReady) => {
      if (this.recoveryWatcher === controller) this.recoveryWatcher = null;
      if (!isReady || controller.signal.aborted) {
        if (!controller.signal.aborted) this.set({ connection: "online" });
        return;
      }
      this.set({ connection: "online" });
      if (BUSY_STATUSES.includes(this.getState().status)) return;
      if (await this.attachToActiveRun()) return;
      if (this.getState().status === "failed") await this.retry();
      else this.clearNetworkError();
    });
  }

  private clearNetworkError(): void {
    const { error, status } = this.getState();
    if (error?.kind === "network") {
      this.set({ error: null, ...(status === "failed" ? { status: "idle" } : {}) });
    }
  }

  /** Steering the run never read (cancelled or failed first) is not lost: it waits in the queue. */
  private requeueUnread(): void {
    const { steering = [], messages } = this.getState();
    if (steering.length > 0) this.set({ steering: [], queued: this.queue.requeue(steering, messages) });
  }

  /** A completed run sends what the user typed meanwhile; after a stop or failure the queue waits for the user. */
  private sendQueuedAfter(status: RunStatus): void {
    if (status !== "completed" && status !== "partial") return;
    const text = this.queue.take();
    if (text === null) return;
    this.set({ queued: [] });
    setTimeout(() => void this.send(text, this.lastOptions), 0);
  }
  private detach(): void {
    this.openGeneration += 1;
    this.cancelRecovery();
    this.idleWatcher?.abort(); this.idleWatcher = null; this.seenMessages = undefined; this.followupsSupported = true;
    this.typewriter.cancel(); this.live.reset(); this.watcher?.abort();
    this.watcher = null; this.run = null; this.assistantId = null; this.approvals.clear();
  }
}

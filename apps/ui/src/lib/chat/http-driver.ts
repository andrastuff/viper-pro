import type { EventStreamItem, ViperClient } from "@/lib/viper/client";
import type { ApprovalView, RunSnapshot } from "@/lib/viper/types";
import { isTerminalStatus, resolveStreamDelay, TerminalAnswer } from "./http-mapping";
import type { HttpDriverOptions } from "./http-driver-options";
import {
  attachedImages, cancelHttpRun, createDurableEventHandlers, loadConversationTokenUsage,
  loadLimitDiagnostics, processStreamItem, resyncRunSnapshot, type ActiveRun,
} from "./http-driver-helpers";
import {
  applyPendingApprovals, handleApprovalRequest,
  runAutoResumeWatch, runStartWithFallback, settleFinishedRun, startNewRun, submitApprovalDecision, submitInputAnswer,
} from "./http-driver-run";
import { ClientToolRunner, withClientActivity } from "./client-tool-runner";
import { SessionHistory } from "./session-history";
import { ApprovalQueue } from "./pending-approvals";
import { AssistantStream } from "./assistant-stream";
import { InputQueue, steerRun } from "./steering";
import { watchRun, type RunWatchHooks } from "./run-watcher";
import { loadAskRequest } from "./ask-request";
import { ConversationObserver, openConversationSnapshot } from "./http-driver-history";
import { syncWaitingRun, type WatchedRun } from "./waiting-run";
import {
  BUSY_STATUSES, EMPTY_CHAT, type ApprovalDecision, type AttachmentImagePayload, type ChatDriver,
  type ChatError, type ChatState, type ConversationSummary, type RunStatus, type SendOptions,
} from "./types";
/** ChatDriver over HTTP/SSE: durable replay, live deltas, client tools, queued approvals, steering and a message queue. */
export class HttpChatDriver extends AssistantStream implements ChatDriver {
  private run: WatchedRun | null = null;
  private watcher: AbortController | null = null;
  private openGeneration = 0;
  private recoveryWatcher: AbortController | null = null;
  private autoResumedKey: string | null = null;
  private acceptedTurn: string | null = null; // turn whose run the server accepted: reloaded after an outage, never re-sent
  private readonly readyPollMs: number;
  private readonly idlePollMs: number;
  private readonly observer: ConversationObserver;
  private readonly approvals = new ApprovalQueue();
  private readonly answer = new TerminalAnswer();
  private readonly history: SessionHistory;
  private readonly delays: readonly number[];
  private readonly getContext: () => Readonly<Record<string, unknown>>;
  private readonly clientTools?: ClientToolRunner;
  private readonly queue: InputQueue;
  private lastOptions: SendOptions = {};
  private cancelRequested = false;
  private startAbort: AbortController | null = null;
  constructor(private readonly api: ViperClient, options: HttpDriverOptions = {}) {
    super(options.newId ?? (() => crypto.randomUUID()), resolveStreamDelay(options.streamDelayMs));
    this.delays = options.reconnectDelaysMs ?? [500, 1000, 2000, 4000, 8000];
    this.readyPollMs = options.readyPollMs ?? 2_000;
    this.idlePollMs = options.idlePollMs ?? 0; // opt-in: the app turns it on (use-chat.tsx); tests and embeds stay timer-free
    this.getContext = options.getContext ?? (() => ({}));
    this.history = new SessionHistory(api);
    this.queue = new InputQueue(this.newId);
    this.observer = new ConversationObserver(api, {
      getState: () => this.getState(), set: patch => this.set(patch), runId: () => this.run?.id,
      isIdle: () => !BUSY_STATUSES.includes(this.getState().status) && this.recoveryWatcher === null,
      clearNetworkError: () => this.clearNetworkError(), attach: active => this.attach(active),
    });
    if (options.clientTools) this.clientTools = new ClientToolRunner(api, options.clientTools, (id, name, status) => this.updateAssistant((m) => withClientActivity(m, id, name, status)));
  }

  async retry(): Promise<void> {
    if (BUSY_STATUSES.includes(this.getState().status)) return;
    this.cancelRecovery();
    const text = this.takeLastUserMessage();
    if (text === null) return;
    const current = this.getState().messages;
    if (current.at(-1)?.role === "assistant") this.set({ messages: current.slice(0, -1) });
    await this.beginAndLaunch(text, this.lastOptions);
  }

  async send(text: string, options: SendOptions = {}): Promise<void> {
    this.lastOptions = options;
    const images = attachedImages(options);
    if (BUSY_STATUSES.includes(this.getState().status) || (text.trim() === "" && images.length === 0)) return;
    this.cancelRecovery();
    this.autoResumedKey = null;
    await this.beginAndLaunch(text, options, images);
  }

  private async beginAndLaunch(text: string, options: SendOptions, images?: readonly AttachmentImagePayload[]): Promise<void> {
    this.cancelRequested = false;
    this.set({ error: null, status: "running", connection: "online", stopping: false });
    if (images) this.appendUser(text, images);
    await runStartWithFallback(
      () => this.startRun(text, options), () => this.attachToActiveRun(), (e) => this.finish("failed", e),
      () => this.cancelRequested, () => this.finish("cancelled"),
    );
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
  decideApproval(decision: ApprovalDecision): Promise<void> {
    return submitApprovalDecision({ api: this.api, decision, approvals: this.approvals, delays: this.delays, connectionHook: this.connectionHook,
      getStatus: () => this.getState().status, getRun: () => this.run, hasWatcher: () => this.watcher !== null,
      awaitApproval: (v) => this.awaitApproval(v), set: (p) => this.set(p), follow: (id, rev) => this.follow(id, rev),
      resync: (id) => this.resync(id), finishFailed: (e) => this.finish("failed", e) });
  }

  answerInput(text: string, answer?: Readonly<Record<string, unknown>>): Promise<void> {
    return submitInputAnswer({ api: this.api, text, answer, inputId: `input-${this.newId()}`, delays: this.delays, connectionHook: this.connectionHook,
      getStatus: () => this.getState().status, getRun: () => this.run, hasWatcher: () => this.watcher !== null,
      appendUser: (t) => this.appendUser(t), set: (p) => this.set(p), beginAssistant: () => this.beginAssistant(),
      follow: (id, rev) => this.follow(id, rev), refresh: id => this.syncWaiting(id), finishFailed: (e) => this.finish("failed", e) });
  }

  protected override set(patch: Partial<ChatState>): void { super.set(patch); if (patch.input && !patch.input.request) void loadAskRequest(this.api, () => this.getState(), (p) => super.set(p)); }
  async stop(): Promise<void> {
    if (this.recoveryWatcher) {
      this.cancelRecovery(); this.startAbort?.abort(); this.cancelRequested = false;
      this.set({ connection: "online", stopping: false });
      return;
    }
    if (!BUSY_STATUSES.includes(this.getState().status)) return;
    this.cancelRequested = true;
    this.startAbort?.abort();
    this.set({ stopping: true });
    if (this.run === null) { if (this.startAbort === null) this.finish("cancelled"); return; }
    await cancelHttpRun({
      api: this.api, runId: this.run.id, getRunId: () => this.run?.id ?? null, getRevision: () => this.run?.revision ?? 0,
      hasWatcher: () => this.watcher !== null, isBusy: () => BUSY_STATUSES.includes(this.getState().status),
      resync: (id) => this.resync(id), follow: (id, rev) => this.follow(id, rev), finishFailed: (e) => this.finish("failed", e),
    });
  }

  async open(conversationId: string): Promise<void> {
    this.detach();
    const generation = this.openGeneration;
    await openConversationSnapshot({ api: this.api, conversationId, generation, getGeneration: () => this.openGeneration,
      history: this.history, queue: this.queue, replace: state => this.replace(state), set: patch => this.set(patch),
      recent: () => this.observer.window.recent(conversationId), setSeenMessages: count => { this.observer.seenMessages = count; },
      attach: active => this.attach(active) });
    if (generation === this.openGeneration) this.observer.start(this.idlePollMs);
  }

  loadOlderMessages = (beforeApply?: () => void): Promise<boolean> => this.observer.loadOlder(beforeApply);
  cancelFollowup = (id: string): Promise<void> => this.observer.cancelFollowup(id);
  reset(): void { this.detach(); this.replace({ ...EMPTY_CHAT, queued: this.queue.load(null) }); }
  /** The user's history from the engine (newest first); this session's list if the host cannot list (older engine). */
  listConversations(): Promise<readonly ConversationSummary[]> { return this.history.list(); } moreConversations() { return this.history.more(); }
  async renameConversation(id: string, title: string): Promise<void> { const error = await this.history.rename(id, title); if (error) this.set({ error }); }
  limitDiagnostics = (messageId: string) => loadLimitDiagnostics(this.api, this.getState().conversationId, messageId);
  conversationTokenUsage = (conversationId: string) => loadConversationTokenUsage(this.api, conversationId);
  partialAnswers = async (conversationId: string) => (await this.api.partialAnswers(conversationId)).answers;
  runDiagnosis = (runId: string, signal?: AbortSignal) => this.api.runDiagnosis(runId, signal);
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
  private startRun(text: string, options: SendOptions): Promise<void> {
    this.startAbort?.abort();
    const controller = new AbortController();
    this.startAbort = controller;
    return startNewRun({
      api: this.api, text, options, key: `run-${this.newId()}`, clientTools: this.clientTools?.names ?? [],
      getState: () => this.getState(), getContext: () => this.getContext(), connectionHook: this.connectionHook,
      queue: this.queue, history: this.history, set: (p) => this.set(p), beginAssistant: () => this.beginAssistant(),
      follow: (id, rev) => this.follow(id, rev), signal: controller.signal,
      isStopped: () => this.cancelRequested, onStoppedBeforeRun: () => this.finish("cancelled"),
    }).finally(() => { if (this.startAbort === controller) this.startAbort = null; });
  }

  private appendUser(text: string, images: readonly AttachmentImagePayload[] = []): void {
    const media = images.length > 0 ? { image: images[0], images: [...images] } : {};
    this.appendMessage({ id: `local-${this.newId()}`, role: "user", text, streaming: false, tools: [], createdAt: Date.now(), ...media });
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
    const generation = this.openGeneration;
    const active = id ? await this.observer.window.status(id).then(snapshot => snapshot.activeRun, () => undefined) : undefined;
    if (generation !== this.openGeneration) return false;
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
    if (this.run?.id !== runId) { this.run = { id: runId, revision, cursor: undefined, lastSequence: 0 }; this.live.reset(); this.modelProgress.reset(); this.answer.reset(); this.acceptedTurn = this.turnKey(); }
    const controller = new AbortController();
    this.watcher = controller;
    void watchRun(runId, controller.signal, this.watchHooks).finally(() => { if (this.watcher === controller) this.watcher = null; });
  }
  private get watchHooks(): RunWatchHooks {
    return { events: this.api.events, delays: this.delays, cursor: () => this.run?.cursor, onItem: (item) => this.onStreamItem(item),
      isOver: () => isTerminalStatus(this.getState().status), resync: (id, signal, expired) => this.resync(id, signal, expired),
      fail: (error) => this.finish("failed", error),
      reconnecting: this.connectionHook, syncWaiting: (id, signal) => this.syncWaiting(id, signal) };
  }

  /** Live deltas and client-tool requests are provisional (no cursor, never progress); durable events apply once. */
  private onStreamItem(item: EventStreamItem): boolean {
    return processStreamItem(item, { run: this.run, handlers: this.handlers, approvals: this.approvals, answer: this.answer,
      getStatus: () => this.getState().status, set: (p) => this.set(p), applyDelta: (d) => this.applyDelta(d), applyProgress: (phase) => this.applyProgress(phase),
      handleClientRequest: (r) => this.clientTools?.handle(r), applyActivity: (e) => this.applyActivity(e), awaitApproval: (v) => this.awaitApproval(v) });
  }
  private readonly handlers = createDurableEventHandlers({ applyActivity: (e) => this.applyActivity(e), set: (p) => this.set(p),
    awaitApproval: (v) => this.awaitApproval(v), finish: (s, err, at) => this.finish(s, err, at), answer: this.answer });
  private awaitApproval(view: ApprovalView): void {
    handleApprovalRequest(view, this.approvals, (p) => this.set(p), (fn) => this.updateAssistant(fn), (d) => this.decideApproval(d));
  }
  private resync(runId: string, signal?: AbortSignal, cursorExpired?: boolean): Promise<boolean> {
    return resyncRunSnapshot(this.api, runId, this.run, (s) => this.applyPending(s), (p) => this.set(p), (st, err) => this.finish(st, err),
      { signal, cursorExpired, restore: (id, recoverySignal) => this.observer.restore(id, recoverySignal), stillCurrent: () => this.run?.id === runId });
  }
  private applyPending(snapshot: RunSnapshot): void {
    applyPendingApprovals(snapshot, this.approvals, (v) => this.awaitApproval(v), (p) => this.set(p), this.getState());
  }
  private syncWaiting(id: string, signal?: AbortSignal): Promise<void> {
    return syncWaitingRun(this.api, this.run, id, this.getState, (p) => this.set(p), (s) => this.applyPending(s),
      () => this.run?.id === id, signal).catch(() => undefined);
  }
  private finish(status: RunStatus, error: ChatError | null = null, at?: number): void {
    this.cancelRequested = false;
    this.startAbort = null;
    settleFinishedRun({ status, error, at, approvals: this.approvals, endAssistant: (t) => this.endAssistant(t),
      isRevealing: (id) => this.typewriter.isRevealing(id), getState: () => this.getState(), set: (p) => this.set(p),
      history: this.history, requeueUnread: () => this.requeueUnread(), sendQueuedAfter: (s) => this.sendQueuedAfter(s),
      scheduleAutoResumeOnReady: () => this.scheduleAutoResumeOnReady() });
    this.observer.seenMessages = undefined;
    this.observer.start(this.idlePollMs);
    void this.observer.refresh().catch(() => undefined);
  }
  private cancelRecovery(): void { this.recoveryWatcher?.abort(); this.recoveryWatcher = null; }
  private scheduleAutoResumeOnReady(): void {
    const checkReady = this.api.ready;
    const turnKey = this.turnKey();
    if (typeof checkReady !== "function" || !turnKey || this.autoResumedKey === turnKey) return;
    this.autoResumedKey = turnKey;
    this.cancelRecovery();
    const controller = new AbortController();
    this.recoveryWatcher = controller;
    this.set({ connection: "reconnecting" });
    runAutoResumeWatch({ checkReady: (sig) => checkReady(sig), controller, readyPollMs: this.readyPollMs,
      clearController: (c) => { if (this.recoveryWatcher === c) this.recoveryWatcher = null; },
      getState: () => this.getState(), set: (p) => this.set(p),
      attachToActiveRun: () => this.attachToActiveRun(), retry: () => this.retry(), clearNetworkError: () => this.clearNetworkError(),
      accepted: this.acceptedTurn === turnKey, reload: () => this.open(this.getState().conversationId ?? "") });
  }
  private turnKey(): string | null { const u = this.getState().messages.findLast((m) => m.role === "user"); return u ? `${this.getState().conversationId ?? "new"}:${u.id}` : null; }
  private clearNetworkError(): void {
    const { error, status } = this.getState();
    if (error?.kind === "network") this.set({ error: null, ...(status === "failed" ? { status: "idle" } : {}) });
  }
  private requeueUnread(): void {
    const { steering = [], messages } = this.getState();
    if (steering.length > 0) this.set({ steering: [], queued: this.queue.requeue(steering, messages) });
  }
  private sendQueuedAfter(status: RunStatus): void {
    if (status !== "completed" && status !== "partial") return;
    const text = this.queue.take();
    if (text === null) return;
    this.set({ queued: [] });
    setTimeout(() => void this.send(text, this.lastOptions), 0);
  }
  private detach(): void {
    this.openGeneration += 1; this.cancelRecovery();
    this.cancelRequested = false; this.startAbort?.abort(); this.startAbort = null;
    this.observer.reset();
    this.typewriter.cancel(); this.live.reset(); this.modelProgress.reset(); this.watcher?.abort();
    this.watcher = null; this.run = null; this.assistantId = null; this.approvals.clear();
  }
}

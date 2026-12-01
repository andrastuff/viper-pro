import { isViperApiError, type ViperClient } from "@/lib/viper/client";
import type { ApprovalView, RunSnapshot } from "@/lib/viper/types";
import { handoffConversationTitle } from "./context-handoff";
import { approvalFrom, chatError, messagesFromHistory } from "./http-mapping";
import { buildStartRunOptions, resolveForeignRunAction, startRecoveryWatch, type ActiveRun } from "./http-driver-helpers";
import { isStaleDecision, type ApprovalQueue } from "./pending-approvals";
import { withReconnect } from "./resilience";
import type { SessionHistory } from "./session-history";
import type { InputQueue } from "./steering";
import { beforeActiveTurn, hasContent } from "./timeline";
import { isAlwaysAllowEnabled } from "../prefs";
import { BUSY_STATUSES, EMPTY_CHAT, type ApprovalDecision, type ChatError, type ChatMessage, type ChatState, type RunStatus, type SendOptions } from "./types";

export async function openConversationSnapshot(ctx: {
  readonly api: ViperClient;
  readonly conversationId: string;
  readonly generation: number;
  readonly getGeneration: () => number;
  readonly history: SessionHistory;
  readonly queue: InputQueue;
  readonly replace: (state: ChatState) => void;
  readonly set: (patch: Partial<ChatState>) => void;
  readonly setSeenMessages: (count: number | undefined) => void;
  readonly attach: (active: ActiveRun) => void;
}): Promise<void> {
  ctx.replace({ ...EMPTY_CHAT, conversationId: ctx.conversationId, queued: ctx.queue.load(ctx.conversationId) });
  try {
    const snapshot = await ctx.api.conversation(ctx.conversationId);
    if (ctx.generation !== ctx.getGeneration()) return;
    ctx.history.remember(ctx.conversationId, handoffConversationTitle(snapshot.title ?? "Percakapan"), snapshot.updatedAt);
    const messages = messagesFromHistory(snapshot.messages);
    ctx.set({ messages: snapshot.activeRun ? beforeActiveTurn(messages, snapshot.activeRun.firstMessageId) : messages });
    ctx.setSeenMessages(snapshot.activeRun ? undefined : snapshot.messages.length);
    if (snapshot.activeRun) ctx.attach(snapshot.activeRun);
  } catch (error) {
    if (ctx.generation !== ctx.getGeneration()) return;
    ctx.set({ error: chatError(error) });
  }
}

export async function pollForeignRun(ctx: {
  readonly api: ViperClient;
  readonly signal: AbortSignal;
  readonly runId: string | undefined;
  readonly seenMessages: number | undefined;
  readonly getState: () => ChatState;
  readonly isIdle: () => boolean;
  readonly clearNetworkError: () => void;
  readonly setSeenMessages: (count: number | undefined) => void;
  readonly set: (patch: Partial<ChatState>) => void;
  readonly attach: (active: ActiveRun) => void;
}): Promise<void> {
  const id = ctx.getState().conversationId;
  if (id === null || !ctx.isIdle()) return;
  const snapshot = await ctx.api.conversation(id);
  if (ctx.signal.aborted || ctx.getState().conversationId !== id || !ctx.isIdle()) return;
  ctx.clearNetworkError();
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

export async function startNewRun(ctx: {
  readonly api: ViperClient;
  readonly text: string;
  readonly options: SendOptions;
  readonly key: string;
  readonly clientTools: readonly string[];
  readonly getState: () => ChatState;
  readonly getContext: () => Record<string, unknown>;
  readonly connectionHook: (on: boolean) => void;
  readonly queue: InputQueue;
  readonly history: SessionHistory;
  readonly set: (patch: Partial<ChatState>) => void;
  readonly beginAssistant: () => void;
  readonly follow: (runId: string, revision: number) => void;
}): Promise<void> {
  const existing = ctx.getState().conversationId;
  const title = handoffConversationTitle(ctx.text);
  const conversationId = existing ?? (await withReconnect(() => ctx.api.createConversation(title), ctx.connectionHook)).conversationId;
  ctx.set({ conversationId });
  ctx.queue.adopt(conversationId);
  ctx.history.remember(conversationId, title, Date.now(), existing === null);
  const accepted = await withReconnect(
    () => ctx.api.startRun(conversationId, ctx.text, ctx.key, ctx.getContext(), buildStartRunOptions(ctx.options, ctx.clientTools)),
    ctx.connectionHook,
  );
  ctx.beginAssistant();
  ctx.follow(accepted.runId, accepted.revision);
}

export function applyPendingApprovals(
  snapshot: RunSnapshot,
  approvals: ApprovalQueue,
  awaitApproval: (view: ApprovalView) => void,
  set: (patch: Partial<ChatState>) => void,
): void {
  const next = approvals.sync(snapshot);
  if (next) awaitApproval(next);
  else if (snapshot.status === "waiting_for_approval") set({ approval: null });
  if (snapshot.status === "waiting_for_input") set({ status: "waiting_for_input", input: { question: snapshot.inputQuestion ?? "" } });
}

export function handleApprovalRequest(
  view: ApprovalView,
  approvals: ApprovalQueue,
  set: (patch: Partial<ChatState>) => void,
  updateAssistant: (fn: (m: ChatMessage) => ChatMessage) => void,
  decideApproval: (decision: "accept") => Promise<void>,
): void {
  const current = approvals.offer(view);
  if (current === null) return;
  if (isAlwaysAllowEnabled()) {
    set({ status: "waiting_for_approval", approval: null });
    void decideApproval("accept");
    return;
  }
  updateAssistant((m) => ({ ...m, streaming: false }));
  set({ status: "waiting_for_approval", approval: approvalFrom(current) });
}

export function runAutoResumeWatch(ctx: {
  readonly checkReady: (signal: AbortSignal) => Promise<boolean>;
  readonly controller: AbortController;
  readonly readyPollMs: number;
  readonly clearController: (controller: AbortController) => void;
  readonly getState: () => ChatState;
  readonly set: (patch: Partial<ChatState>) => void;
  readonly attachToActiveRun: () => Promise<boolean>;
  readonly retry: () => Promise<void>;
  readonly clearNetworkError: () => void;
  /** The server accepted this turn's run: it may have finished during the outage, so reload instead of re-sending. */
  readonly accepted: boolean;
  readonly reload: () => Promise<void>;
}): void {
  startRecoveryWatch(ctx.checkReady, ctx.controller, ctx.readyPollMs, async (isReady) => {
    ctx.clearController(ctx.controller);
    if (!isReady || ctx.controller.signal.aborted) {
      if (!ctx.controller.signal.aborted) ctx.set({ connection: "online" });
      return;
    }
    ctx.set({ connection: "online" });
    if (BUSY_STATUSES.includes(ctx.getState().status)) return;
    if (await ctx.attachToActiveRun()) return;
    // Review 2026-11-30: re-sending an accepted turn could run the same request twice (e.g. "deploy the release").
    if (ctx.getState().status === "failed" && !ctx.accepted) await ctx.retry();
    else if (ctx.accepted) { await ctx.reload(); ctx.clearNetworkError(); }
    else ctx.clearNetworkError();
  });
}

export function settleFinishedRun(ctx: {
  readonly status: RunStatus;
  readonly error: ChatError | null;
  readonly at?: number;
  readonly approvals: ApprovalQueue;
  readonly endAssistant: (at?: number) => void;
  readonly isRevealing: (id: string) => boolean;
  readonly getState: () => ChatState;
  readonly set: (patch: Partial<ChatState>) => void;
  readonly history: SessionHistory;
  readonly requeueUnread: () => void;
  readonly sendQueuedAfter: (status: RunStatus) => void;
  readonly scheduleAutoResumeOnReady: () => void;
}): void {
  ctx.approvals.reset();
  ctx.endAssistant(ctx.at);
  const messages = ctx.getState().messages.filter((m) => hasContent(m) || ctx.isRevealing(m.id));
  ctx.set({ status: ctx.status, error: ctx.error, approval: null, input: null, messages });
  ctx.history.settled(ctx.getState().conversationId, ctx.status);
  ctx.requeueUnread();
  ctx.sendQueuedAfter(ctx.status);
  if (ctx.status === "failed" && ctx.error?.kind === "network") ctx.scheduleAutoResumeOnReady();
}

export async function runStartWithFallback(
  start: () => Promise<void>,
  attachToActiveRun: () => Promise<boolean>,
  finishFailed: (error: ChatError) => void,
): Promise<void> {
  try {
    await start();
  } catch (error) {
    if (!(isViperApiError(error) && error.code === "INVALID_STATE" && (await attachToActiveRun()))) {
      finishFailed(chatError(error));
    }
  }
}

export async function submitApprovalDecision(ctx: {
  readonly api: ViperClient;
  readonly decision: ApprovalDecision;
  readonly approvals: ApprovalQueue;
  readonly delays: Parameters<typeof withReconnect>[2];
  readonly connectionHook: (on: boolean) => void;
  readonly getStatus: () => RunStatus;
  readonly getRun: () => { id: string; revision: number } | null;
  readonly hasWatcher: () => boolean;
  readonly awaitApproval: (view: ApprovalView) => void;
  readonly set: (patch: Partial<ChatState>) => void;
  readonly follow: (runId: string, revision: number) => void;
  readonly resync: (runId: string) => Promise<boolean>;
  readonly finishFailed: (error: ChatError) => void;
}): Promise<void> {
  const taken = ctx.getStatus() === "waiting_for_approval" ? ctx.approvals.take() : null;
  if (taken === null) return;
  if (taken.next) ctx.awaitApproval(taken.next);
  else ctx.set({ approval: null, status: "running" });
  const { approvalId, revision, proposal } = taken.decided;
  try {
    await withReconnect(() => ctx.api.decideApproval(approvalId, revision, proposal, ctx.decision), ctx.connectionHook, ctx.delays);
    const run = ctx.getRun();
    if (!ctx.hasWatcher() && run) ctx.follow(run.id, run.revision);
  } catch (error) {
    const run = ctx.getRun();
    if (!isStaleDecision(error) || !run) return ctx.finishFailed(chatError(error));
    await withReconnect(() => ctx.resync(run.id), ctx.connectionHook, ctx.delays).then(
      (over) => { if (!over && !ctx.hasWatcher()) ctx.follow(run.id, run.revision); },
      (resyncError: unknown) => ctx.finishFailed(chatError(resyncError)),
    );
  }
}

export async function submitInputAnswer(ctx: {
  readonly api: ViperClient;
  readonly text: string;
  readonly answer?: Readonly<Record<string, unknown>> | undefined;
  readonly inputId: string;
  readonly delays: Parameters<typeof withReconnect>[2];
  readonly connectionHook: (on: boolean) => void;
  readonly getStatus: () => RunStatus;
  readonly getRun: () => { id: string; revision: number } | null;
  readonly hasWatcher: () => boolean;
  readonly appendUser: (text: string) => void;
  readonly set: (patch: Partial<ChatState>) => void;
  readonly beginAssistant: () => void;
  readonly follow: (runId: string, revision: number) => void;
  readonly finishFailed: (error: ChatError) => void;
}): Promise<void> {
  const run = ctx.getRun();
  if (run === null || ctx.getStatus() !== "waiting_for_input" || ctx.text.trim() === "") return;
  ctx.appendUser(ctx.text);
  ctx.set({ input: null, status: "running" });
  ctx.beginAssistant();
  try {
    await withReconnect(() => (ctx.answer ? ctx.api.submitInput(run.id, ctx.inputId, run.revision, ctx.text, ctx.answer) : ctx.api.submitInput(run.id, ctx.inputId, run.revision, ctx.text)), ctx.connectionHook, ctx.delays);
    if (!ctx.hasWatcher()) ctx.follow(run.id, run.revision);
  } catch (error) {
    ctx.finishFailed(chatError(error));
  }
}

import { isViperApiError, type ViperClient } from "@/lib/viper/client";
import type { ApprovalView, RunSnapshot } from "@/lib/viper/types";
import { handoffConversationTitle } from "./context-handoff";
import { approvalFrom, chatError } from "./http-mapping";
import { buildStartRunOptions, startRecoveryWatch } from "./http-driver-helpers";
import { isStaleDecision, type ApprovalQueue } from "./pending-approvals";
import { ReconnectAbortedError, withReconnect } from "./resilience";
import type { SessionHistory } from "./session-history";
import type { InputQueue } from "./steering";
import { hasContent } from "./timeline";
import { automaticApproval } from "../auth/approval-mode";
import { isWaitingStatus } from "./waiting-run";
import { BUSY_STATUSES, type ApprovalDecision, type ChatError, type ChatMessage, type ChatState, type RunStatus, type SendOptions } from "./types";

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
  readonly signal?: AbortSignal;
  readonly isStopped?: () => boolean;
  readonly onStoppedBeforeRun?: () => void;
}): Promise<void> {
  const existing = ctx.getState().conversationId;
  const title = handoffConversationTitle(ctx.text);
  const conversationId = existing ?? (await withReconnect(() => ctx.api.createConversation(title), ctx.connectionHook, undefined, ctx.signal)).conversationId;
  ctx.set({ conversationId });
  ctx.queue.adopt(conversationId);
  ctx.history.remember(conversationId, title, Date.now(), existing === null);
  if (ctx.isStopped?.()) {
    ctx.onStoppedBeforeRun?.();
    return;
  }
  const accepted = await withReconnect(
    () => ctx.api.startRun(conversationId, ctx.text, ctx.key, ctx.getContext(), buildStartRunOptions(ctx.options, ctx.clientTools)),
    ctx.connectionHook,
    undefined,
    ctx.signal,
  );
  ctx.beginAssistant();
  if (ctx.isStopped?.()) {
    const snap = await ctx.api.cancel(accepted.runId).catch(() => undefined);
    if (snap?.status === "cancelled") {
      ctx.onStoppedBeforeRun?.();
      return;
    }
  }
  ctx.follow(accepted.runId, accepted.revision);
}

export function applyPendingApprovals(
  snapshot: RunSnapshot,
  approvals: ApprovalQueue,
  awaitApproval: (view: ApprovalView) => void,
  set: (patch: Partial<ChatState>) => void,
  current: ChatState,
): void {
  const next = approvals.sync(snapshot);
  if (snapshot.status === "waiting_for_approval") {
    if (!next) set({ status: "waiting_for_approval", approval: null, input: null });
    else if (!approvals.current) awaitApproval(next);
    return;
  }
  if (snapshot.status === "waiting_for_input") {
    const question = snapshot.inputQuestion ?? "";
    if (current.input?.question !== question || current.input.revision !== snapshot.revision) {
      set({ status: "waiting_for_input", approval: null, input: { question, revision: snapshot.revision } });
    }
  } else if (isWaitingStatus(current.status)) {
    set({ status: "running", approval: null, input: null });
  }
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
  const allowed = automaticApproval(view);
  if (allowed === true) {
    set({ status: "waiting_for_approval", approval: null });
    void decideApproval("accept");
    return;
  }
  updateAssistant((m) => ({ ...m, streaming: false }));
  set({ status: "waiting_for_approval", approval: approvalFrom(current), input: null });
  if (allowed === false) return;
  void allowed.then(confirmed => {
    if (confirmed && approvals.current === current) return decideApproval("accept");
  });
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
  ctx.set({ status: ctx.status, error: ctx.error, approval: null, input: null, messages, stopping: false });
  ctx.history.settled(ctx.getState().conversationId, ctx.status);
  ctx.requeueUnread();
  ctx.sendQueuedAfter(ctx.status);
  if (ctx.status === "failed" && ctx.error?.kind === "network") ctx.scheduleAutoResumeOnReady();
}

export async function runStartWithFallback(
  start: () => Promise<void>,
  attachToActiveRun: () => Promise<boolean>,
  finishFailed: (error: ChatError) => void,
  isStopped?: () => boolean,
  finishCancelled?: () => void,
): Promise<void> {
  try {
    await start();
  } catch (error) {
    if (isStopped?.() || error instanceof ReconnectAbortedError) {
      finishCancelled?.();
      return;
    }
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

interface InputAnswerContext {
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
  readonly refresh: (runId: string) => Promise<void>;
  readonly finishFailed: (error: ChatError) => void;
}

export async function submitInputAnswer(ctx: InputAnswerContext): Promise<void> {
  const run = ctx.getRun();
  if (run === null || ctx.getStatus() !== "waiting_for_input" || ctx.text.trim() === "") return;
  const revision = run.revision;
  try {
    const accepted = await withReconnect(() => (ctx.answer ? ctx.api.submitInput(run.id, ctx.inputId, revision, ctx.text, ctx.answer) : ctx.api.submitInput(run.id, ctx.inputId, revision, ctx.text)), ctx.connectionHook, ctx.delays);
    if (ctx.getRun() !== run) return;
    run.revision = Math.max(run.revision, accepted.revision);
    if (ctx.getStatus() === "waiting_for_input") {
      ctx.appendUser(ctx.text);
      ctx.set({ input: null, status: "running", error: null });
      ctx.beginAssistant();
    }
    if (!ctx.hasWatcher()) ctx.follow(run.id, accepted.revision);
  } catch (error) {
    if (ctx.getRun() !== run) return;
    return recoverInputAnswer(ctx, run.id, error);
  }
}

function recoverInputAnswer(ctx: InputAnswerContext, runId: string, error: unknown): Promise<void> | void {
  if (isStaleDecision(error)) return ctx.refresh(runId);
  if (isViperApiError(error) && error.code === "INVALID_REQUEST") {
    ctx.set({ error: { kind: "unknown", retryable: false, message: "Jawaban tidak sesuai dengan pertanyaan. Periksa pilihan dan coba lagi." } });
    return;
  }
  ctx.finishFailed(chatError(error));
}

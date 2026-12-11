import type { EventStreamItem, ViperClient } from "@/lib/viper/client";
import type { ApprovalView, ConversationSnapshot, DurableEvent, RunSnapshot } from "@/lib/viper/types";
import { chatError, endError, isTerminalStatus, messagesFromHistory, TerminalAnswer } from "./http-mapping";
import { TOOL_OUTCOME, type ApprovalQueue } from "./pending-approvals";
import { waitForBackendReady } from "./resilience";
import { beforeActiveTurn } from "./timeline";
import { recordWaitingSnapshot, type WatchedRun } from "./waiting-run";
import type { AttachmentImagePayload, ChatError, ChatMessage, ChatState, RunStatus, SendOptions } from "./types";

export type ActiveRun = NonNullable<ConversationSnapshot["activeRun"]>;
export type FollowupItem = Awaited<ReturnType<ViperClient["followups"]>>["followups"][number];

export async function loadLimitDiagnostics(api: ViperClient, conversationId: string | null, messageId: string) {
  return conversationId ? await api.limitDiagnostics?.(conversationId, messageId).catch(() => null) ?? null : null;
}

type TokenUsage = Awaited<ReturnType<NonNullable<ViperClient["conversationTokenUsage"]>>> | null;
const inflightTokenUsage = new WeakMap<ViperClient, Map<string, Promise<TokenUsage>>>();

/** Concurrent loads for the same conversation share one request; nothing is cached once it settles. */
export function loadConversationTokenUsage(api: ViperClient, conversationId: string): Promise<TokenUsage> {
  let perApi = inflightTokenUsage.get(api);
  if (!perApi) { perApi = new Map(); inflightTokenUsage.set(api, perApi); }
  const running = perApi.get(conversationId);
  if (running) return running;
  const started = (async () => await api.conversationTokenUsage?.(conversationId).catch(() => null) ?? null)()
    .finally(() => { perApi.delete(conversationId); });
  perApi.set(conversationId, started);
  return started;
}

export type FollowupsFetchResult =
  | { readonly ok: true; readonly followups: readonly FollowupItem[] }
  | { readonly ok: false; readonly unsupported: boolean };

export async function fetchFollowupsList(api: ViperClient, conversationId: string): Promise<FollowupsFetchResult> {
  const list = (api as Partial<Pick<ViperClient, "followups">>).followups;
  if (typeof list !== "function") return { ok: false, unsupported: false };
  try {
    const { followups } = await list(conversationId);
    return { ok: true, followups };
  } catch (error) {
    return { ok: false, unsupported: error instanceof Error && "status" in error && error.status === 404 };
  }
}

export function sameFollowups(before: readonly FollowupItem[], after: readonly FollowupItem[]): boolean {
  return before.length === after.length && before.every((item, index) => item.id === after[index]?.id && item.phase === after[index]?.phase);
}

export type ForeignRunAction =
  | { readonly kind: "attach"; readonly active: ActiveRun; readonly messages: readonly ChatMessage[] }
  | { readonly kind: "sync"; readonly messages: readonly ChatMessage[]; readonly resetFailed: boolean }
  | { readonly kind: "none"; readonly seenCount?: number };

export function resolveForeignRunAction(
  snapshot: ConversationSnapshot,
  currentRunId: string | undefined,
  seenMessages: number | undefined,
  currentStatus: RunStatus,
): ForeignRunAction {
  const active = snapshot.activeRun;
  if (active && active.id !== currentRunId) {
    return {
      kind: "attach",
      active,
      messages: beforeActiveTurn(messagesFromHistory(snapshot.messages), active.firstMessageId),
    };
  }
  if (!active && seenMessages !== undefined && snapshot.messages.length !== seenMessages) {
    return {
      kind: "sync",
      messages: messagesFromHistory(snapshot.messages),
      resetFailed: currentStatus === "failed",
    };
  }
  return { kind: "none", seenCount: active ? undefined : snapshot.messages.length };
}

export function buildStartRunOptions(options: SendOptions, clientTools: readonly string[]) {
  return {
    ...(options.effort ? { effort: options.effort } : {}),
    ...(options.tokenBudget ? { tokenBudget: options.tokenBudget } : {}),
    ...(options.delegation ? { delegation: options.delegation } : {}),
    clientTools,
    ...(options.image ? { image: options.image } : {}),
    ...(options.images && options.images.length > 0 ? { images: options.images } : {}),
  };
}

export function createDurableEventHandlers(ctx: {
  readonly applyActivity: (event: DurableEvent) => void;
  readonly set: (patch: Partial<ChatState>) => void;
  readonly awaitApproval: (view: ApprovalView) => void;
  readonly finish: (status: RunStatus, error?: ChatError | null, at?: number) => void;
  readonly answer: TerminalAnswer;
}): Readonly<Record<string, (event: DurableEvent) => void>> {
  return {
    "run.started": (e) => { ctx.applyActivity(e); ctx.set({ status: "running" }); },
    "approval.required": (e) => ctx.awaitApproval(e.payload.approval as ApprovalView),
    "run.input_required": (e) => ctx.set({ status: "waiting_for_input", approval: null, input: {
      question: String(e.payload.question ?? ""), ...(typeof e.payload.revision === "number" ? { revision: e.payload.revision } : {}),
    } }),
    "run.completed": (e) => ctx.finish("completed", null, e.occurredAt),
    "run.partial": (e) => ctx.finish("partial", endError(ctx.answer.endedWith(e), e.payload.reason), e.occurredAt),
    "run.failed": (e) => ctx.finish("failed", endError(ctx.answer.endedWith(e), e.payload.reason), e.occurredAt),
    "run.cancelled": (e) => ctx.finish("cancelled", null, e.occurredAt),
  };
}

type RunCursor = Pick<WatchedRun, "revision" | "waitingSnapshotSequence"> & { cursor?: string | undefined };
function terminalRunError(snapshot: RunSnapshot): ChatError | null {
  if (snapshot.status !== "failed" && snapshot.status !== "partial") return null;
  const fallback = snapshot.status === "failed" ? "MODEL_FAILURE" : undefined;
  return endError(snapshot.finalMessage?.id, snapshot.reason ?? fallback);
}

interface ResyncOptions {
  readonly signal?: AbortSignal | undefined;
  readonly cursorExpired?: boolean | undefined;
  readonly stillCurrent?: () => boolean;
  readonly restore?: (id: string, signal: AbortSignal) => Promise<Partial<ChatState>>;
}

function snapshotSignal(lifetime?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(10_000);
  return lifetime ? AbortSignal.any([lifetime, timeout]) : timeout;
}

async function restoreRunHistory(api: ViperClient, id: string, signal: AbortSignal, restore: ResyncOptions["restore"]): Promise<Partial<ChatState>> {
  return restore ? restore(id, signal) : { messages: messagesFromHistory((await api.conversation(id, signal)).messages) };
}

function applyResyncHistory(run: RunCursor | null, snapshot: RunSnapshot, history: Partial<ChatState> | undefined, set: (patch: Partial<ChatState>) => void): void {
  if (run) {
    recordWaitingSnapshot(run, snapshot);
    if (history) run.cursor = snapshot.eventCursor;
  }
  if (history) set(history);
}

export async function resyncRunSnapshot(
  api: ViperClient,
  runId: string,
  run: RunCursor | null,
  applyPending: (snapshot: RunSnapshot) => void,
  set: (patch: Partial<ChatState>) => void,
  finish: (status: RunStatus, error?: ChatError | null) => void,
  options?: ResyncOptions,
): Promise<boolean> {
  const opts = options ?? {};
  const signal = snapshotSignal(opts.signal);
  const snapshot = await api.run(runId, signal);
  const current = () => !opts.signal?.aborted && (opts.stillCurrent?.() ?? true);
  const stale = () => snapshot.revision < (run?.revision ?? 0);
  if (!current()) return true;
  signal.throwIfAborted();
  if (stale()) return false;
  const terminal = isTerminalStatus(snapshot.status);
  const history = terminal || opts.cursorExpired ? await restoreRunHistory(api, snapshot.conversationId, signal, opts.restore) : undefined;
  if (!current()) return true;
  signal.throwIfAborted();
  if (stale()) return false;
  applyResyncHistory(run, snapshot, history, set);
  applyPending(snapshot);
  if (terminal) finish(snapshot.status as RunStatus, terminalRunError(snapshot));
  return terminal;
}

export function startRecoveryWatch(
  checkReady: (signal: AbortSignal) => Promise<boolean>,
  controller: AbortController,
  readyPollMs: number,
  onDone: (isReady: boolean) => Promise<void>,
): void {
  void waitForBackendReady(checkReady, controller.signal, readyPollMs).then(onDone);
}

type StreamItemContext = {
  readonly run: WatchedRun | null;
  readonly handlers: Readonly<Record<string, (event: DurableEvent) => void>>;
  readonly approvals: ApprovalQueue;
  readonly answer: TerminalAnswer;
  readonly getStatus: () => RunStatus;
  readonly set: (patch: Partial<ChatState>) => void;
  readonly applyDelta: (delta: NonNullable<EventStreamItem["delta"]>) => void;
  readonly applyProgress: (progress: Extract<EventStreamItem, { progress: unknown }>["progress"]) => void;
  readonly handleClientRequest: (req: NonNullable<EventStreamItem["clientRequest"]>) => void;
  readonly applyActivity: (event: DurableEvent) => void;
  readonly awaitApproval: (view: ApprovalView) => void;
};

function settleToolApproval(event: DurableEvent, ctx: StreamItemContext): void {
  const next = event.toolCallId && TOOL_OUTCOME.test(event.type) ? ctx.approvals.settle(event.toolCallId) : undefined;
  if (next) ctx.awaitApproval(next);
  else if (next === null && ctx.getStatus() === "waiting_for_approval") ctx.set({ approval: null, status: "running" });
}

function acceptDurableEvent(event: DurableEvent, ctx: StreamItemContext): boolean {
  if (ctx.run === null || event.runId !== ctx.run.id || event.sequence <= ctx.run.lastSequence) return false;
  ctx.run.lastSequence = event.sequence;
  if (supersededWait(event, ctx.run)) {
    if (event.type === "run.started" && ctx.getStatus() === "running") ctx.applyActivity(event);
    return true;
  }
  if (typeof event.payload.revision === "number") ctx.run.revision = event.payload.revision;
  const handler = ctx.handlers[event.type];
  if (handler) handler(event);
  else {
    ctx.applyActivity(event);
    settleToolApproval(event, ctx);
  }
  ctx.answer.observe(event);
  return true;
}

function supersededWait(event: DurableEvent, run: WatchedRun): boolean {
  if (!["run.started", "run.input_required", "approval.required"].includes(event.type)) return false;
  if (event.sequence <= (run.waitingSnapshotSequence ?? 0)) return true;
  const revision = event.payload.revision;
  return typeof revision === "number" && revision < run.revision;
}

function acceptProgress(progress: Parameters<StreamItemContext["applyProgress"]>[0], ctx: StreamItemContext): false {
  const status = ctx.getStatus();
  if (ctx.run?.id === progress.runId && (status === "running" || status === "queued")) ctx.applyProgress(progress);
  return false;
}

export function processStreamItem(item: EventStreamItem, ctx: StreamItemContext): boolean {
  if ("open" in item) return false;
  if ("progress" in item) return acceptProgress(item.progress, ctx);
  if (item.delta) {
    if (ctx.run?.id === item.delta.runId) ctx.applyDelta(item.delta);
    return false;
  }
  if (item.clientRequest) {
    ctx.handleClientRequest(item.clientRequest);
    return false;
  }
  if (ctx.run && item.cursor) ctx.run.cursor = item.cursor;
  return acceptDurableEvent(item.event, ctx);
}

export function attachedImages(options: SendOptions): readonly AttachmentImagePayload[] {
  if (options.images && options.images.length > 0) return options.images;
  return options.image ? [options.image] : [];
}

interface CancelRunContext {
  readonly api: ViperClient;
  readonly runId: string;
  readonly getRunId: () => string | null;
  readonly getRevision: () => number;
  readonly hasWatcher: () => boolean;
  readonly isBusy: () => boolean;
  readonly resync: (runId: string) => Promise<boolean>;
  readonly follow: (runId: string, revision: number) => void;
  readonly finishFailed: (error: ChatError) => void;
}

async function settlePostCancel(ctx: CancelRunContext, cancelled: boolean): Promise<void> {
  if (ctx.getRunId() !== ctx.runId || !ctx.isBusy()) return;
  if (!cancelled && ctx.hasWatcher()) return;
  const settled = await ctx.resync(ctx.runId);
  const currentId = ctx.getRunId();
  if (!settled && currentId === ctx.runId && !ctx.hasWatcher()) ctx.follow(currentId, ctx.getRevision());
}

export async function cancelHttpRun(ctx: CancelRunContext): Promise<void> {
  try {
    const snap = await ctx.api.cancel(ctx.runId);
    await settlePostCancel(ctx, snap?.status === "cancelled");
  } catch (error) {
    if (ctx.getRunId() !== ctx.runId || !ctx.isBusy()) return;
    const settled = await ctx.resync(ctx.runId).catch(() => false);
    if (!settled) ctx.finishFailed(chatError(error));
  }
}

import type { ViperClient } from "@/lib/viper/client";
import type { RunSnapshot } from "@/lib/viper/types";
import { messagesFromHistory, textOf } from "./http-mapping";
import type { ChatState, RunStatus } from "./types";

export interface WatchedRun {
  readonly id: string;
  revision: number;
  cursor: string | undefined;
  lastSequence: number;
  waitingSnapshotSequence?: number;
}

export function recordWaitingSnapshot(run: Pick<WatchedRun, "revision" | "waitingSnapshotSequence">, snapshot: RunSnapshot): void {
  run.revision = Math.max(run.revision, snapshot.revision);
  run.waitingSnapshotSequence = Math.max(run.waitingSnapshotSequence ?? 0, snapshot.lastEventSequence ?? 0);
}

export function isWaitingStatus(status: RunStatus): boolean {
  return status === "waiting_for_input" || status === "waiting_for_approval";
}

export async function syncWaitingRun(
  api: ViperClient, run: WatchedRun | null, runId: string, getState: () => ChatState,
  set: (patch: Partial<ChatState>) => void, apply: (snapshot: RunSnapshot) => void, current: () => boolean,
  lifetime?: AbortSignal,
): Promise<void> {
  const { status, input } = getState();
  if (!run || !canSyncWait(run, runId, status, current)) return;
  const signal = probeSignal(lifetime);
  const snapshot = await api.run(runId, signal);
  const fresh = () => !signal.aborted && current() && isWaitingStatus(getState().status) && snapshot.revision >= run.revision;
  if (!fresh()) return;
  if (input && inputWasAnswered(input, snapshot)) {
    const history = await recentHistory(api, snapshot.conversationId, signal).catch(() => undefined);
    if (!fresh()) return;
    if (history && sameInput(getState().input, input)) insertRemoteAnswer(getState(), history, set);
  }
  recordWaitingSnapshot(run, snapshot);
  apply(snapshot);
}

function probeSignal(lifetime?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(4_000);
  return lifetime ? AbortSignal.any([lifetime, timeout]) : timeout;
}

function canSyncWait(run: WatchedRun, runId: string, status: RunStatus, current: () => boolean): boolean {
  return run.id === runId && isWaitingStatus(status) && current();
}

function sameInput(current: ChatState["input"], previous: NonNullable<ChatState["input"]>): boolean {
  return current?.question === previous.question && current.revision === previous.revision;
}

function inputWasAnswered(input: NonNullable<ChatState["input"]>, snapshot: RunSnapshot): boolean {
  return snapshot.status !== "waiting_for_input" || (input.revision !== undefined && snapshot.revision > input.revision);
}

async function recentHistory(api: ViperClient, id: string, signal: AbortSignal) {
  if (typeof api.conversationHistory === "function") {
    const recent = await api.conversationHistory(id, { mode: "recent" }, signal).catch(() => undefined);
    if (recent) return recent.messages;
  }
  signal.throwIfAborted();
  return (await api.conversation(id, signal)).messages;
}

function insertRemoteAnswer(state: ChatState, history: Awaited<ReturnType<typeof recentHistory>>, set: (patch: Partial<ChatState>) => void) {
  const questionIndex = state.messages.findLastIndex(message => message.role === "assistant" &&
    (message.askRequest && message.askRequest.question === state.input?.request?.question || message.text === state.input?.question));
  const question = state.messages[questionIndex];
  if (!question) return;
  const rawIndex = history.findLastIndex(message => message.role === "assistant" &&
    (message.id === question.id || !question.askRequest && textOf(message.content) === state.input?.question));
  if (rawIndex < 0) return;
  const answer = history[rawIndex + 1];
  if (answer?.role !== "user" || state.messages.some(message => message.id === answer.id)) return;
  const [rendered] = messagesFromHistory([answer]);
  if (rendered) set({ messages: [...state.messages.slice(0, questionIndex + 1), rendered, ...state.messages.slice(questionIndex + 1)] });
}

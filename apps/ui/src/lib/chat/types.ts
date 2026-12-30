/**
 * CONTRACT between the chat UI (components) and chat data (drivers). UI code imports only these
 * types and the `useChat` hook; it never calls HTTP/SSE itself. Two drivers implement it:
 * - MockChatDriver (now): scripted scenarios for building the UI without a backend.
 * - HttpChatDriver (U2-01): viper-host HTTP + SSE.
 * Change this file only by agreement (record it in docs/progress.md): both sides depend on it.
 */

/** Mirrors the engine run lifecycle; `idle` = no run yet in this conversation. */
export type RunStatus =
  | "idle"
  | "queued"
  | "running"
  | "waiting_for_approval"
  | "waiting_for_input"
  | "completed"
  | "partial"
  | "failed"
  | "cancelled";

export type ToolStatus = "running" | "succeeded" | "failed" | "unknown";

/** A tool the assistant called during its turn (shown as "Mencari data karyawan…"). */
export interface ToolActivity {
  /** Set only from the exact native proposal name, before remote alias formatting. */
  readonly memoryProposal?: true;
  readonly projectCheck?: true;
  readonly id: string;
  /** Tool name as the engine reports it, e.g. hris_employees_get_profile. */
  readonly name: string;
  /** Short human label for the UI, e.g. "Profil karyawan"; may fall back to name. */
  readonly title: string;
  readonly status: ToolStatus;
  /** Arguments the model passed (from the assistant tool call); absent for client-only activity. */
  readonly arguments?: Readonly<Record<string, unknown>>;
  /** Engine clock (epoch ms) when the tool started / settled; absent in reloaded history. */
  readonly startedAt?: number;
  readonly endedAt?: number;
  /** Readable, bounded tool output (text and JSON) for the detail view; never raw secrets from the UI side. */
  readonly result?: string;
  /** Structured tool output (first JSON block, bounded <=64 KB) for specialized views. */
  readonly resultData?: unknown;
}

/**
 * What the assistant did during one answer, top to bottom: narration between steps, tools (by id in
 * `ChatMessage.tools`). The final answer stays in `ChatMessage.text`.
 */
export type TimelineEntry =
  | { readonly kind: "note"; readonly id: string; readonly text: string }
  | { readonly kind: "tool"; readonly id: string };

/** Run clock for one answer: shown live while working, as a summary afterwards. */
export interface RunActivity {
  readonly startedAt: number;
  readonly endedAt?: number;
  /** Last engine step index (model/tool rounds). */
  readonly steps: number;
  /** True between `step.started` and the step's first output: the model is thinking. */
  readonly thinking?: boolean;
  readonly modelPhase?: "reasoning" | "tool_call" | null;
}

/** A message typed while Viper was working: steered into the run, or queued for after it. */
export interface QueuedInput {
  readonly id: string;
  readonly text: string;
}

export interface AttachmentImagePayload {
  readonly data: string;
  readonly mimeType: string;
  readonly name?: string;
}

export interface ChatMessage {
  readonly charts?: readonly import("@/lib/charts/types").ChartArtifact[];
  readonly memorySuggestions?: readonly import("@/lib/memory/types").MemorySuggestion[];
  readonly id: string;
  readonly role: "user" | "assistant";
  /** Markdown for assistant messages (render sanitised); plain text for user messages. */
  readonly text: string;
  /** True while assistant text is still arriving. */
  readonly streaming: boolean;
  readonly tools: readonly ToolActivity[];
  readonly createdAt: number;
  /** Ordered steps (assistant only). Absent = show `tools` in order (mock/older data). */
  readonly timeline?: readonly TimelineEntry[];
  readonly activity?: RunActivity;
  /** Stored ID of the last answer text in this bubble; `id` can be a live or an earlier merged message. */
  readonly answerId?: string;
  /** Real engine notice ID when the displayed bubble merges several messages. */
  readonly limitMessageId?: string;
  readonly budgetClosing?: true | "step_limit";
  readonly askRequest?: import("@/lib/ask-user/request").AskRequest;
  /** Provisional commentary that preceded a structured question in this tab. */
  readonly askPreludeFor?: string;
  readonly image?: AttachmentImagePayload;
  readonly images?: readonly AttachmentImagePayload[];
}

/** A write action waiting for the user: show tool, summary and arguments, then Accept/Reject. */
export interface PendingApproval {
  readonly approvalId: string;
  readonly toolName: string;
  readonly toolTitle: string;
  readonly summary: string;
  readonly arguments: Readonly<Record<string, unknown>>;
  /** Epoch ms after which the approval expires; null when unknown. */
  readonly expiresAt: number | null;
}

/** The assistant needs more information before it can continue. */
export interface PendingInput {
  readonly question: string;
  readonly revision?: number;
  /** Structured form (options, recommendation) when Viper asked with viper_ask_user; absent = plain text question. */
  readonly request?: import("@/lib/ask-user/request").AskRequest;
}

export type ChatErrorKind = "auth" | "network" | "provider" | "not_found" | "unknown";

/** Already user-facing (Indonesian); never contains stack traces or tokens. */
export interface ChatError {
  readonly kind: ChatErrorKind;
  readonly message: string;
  /** false when "Coba lagi" (re-send the last message) makes no sense, e.g. a failed delete. */
  readonly retryable?: boolean;
}

export interface SendOptions {
  readonly effort?: "low" | "medium" | "high";
  readonly tokenBudget?: import("./run-token-budget").RunTokenBudget;
  readonly delegation?: "off" | "auto";
  readonly image?: AttachmentImagePayload;
  readonly images?: readonly AttachmentImagePayload[];
}

export interface ConversationSummary {
  readonly id: string;
  readonly title: string;
  readonly updatedAt: number;
  /** Viper is waiting for the user's answer here (sidebar "Menunggu jawaban"). */
  readonly waiting?: boolean;
}

export interface ChatState {
  readonly conversationId: string | null;
  readonly messages: readonly ChatMessage[];
  readonly hasOlderMessages?: boolean;
  readonly status: RunStatus;
  readonly approval: PendingApproval | null;
  readonly input: PendingInput | null;
  readonly error: ChatError | null;
  /** Messages waiting for the current run to end (sent automatically after a completed run). */
  readonly queued?: readonly QueuedInput[];
  /** Steering accepted by the run (id = engine message id), not yet read: it joins at the run's next step. */
  readonly steering?: readonly QueuedInput[];
  /** "reconnecting" while the backend is unreachable and the UI retries automatically (the run continues server-side). */
  readonly connection?: "online" | "reconnecting";
  /**
   * Whether the host accepts messages during a run (mid-run steering). undefined = not known yet,
   * false = this host refused, so new messages are queued instead.
   */
  readonly canSteer?: boolean;
  /** Follow-ups Viper scheduled in this conversation that are waiting or running (spinner cards under the last message). */
  readonly followups?: readonly import("@/lib/viper/types").ScheduledFollowup[];
  /** True right after user clicks Stop until Core confirms terminal state. */
  readonly stopping?: boolean;
}

export type ApprovalDecision = "accept" | "reject";

export interface ChatDriver {
  getState(): ChatState;
  /** Called after every state change; returns an unsubscribe function. */
  subscribe(listener: () => void): () => void;
  /** Starts a run with a user message (creates the conversation when needed). */
  /** `effort`: composer mode for this message's run (engine StartRun.options.effort); absent = host default. */
  send(text: string, options?: SendOptions): Promise<void>;
  /** Re-sends the last user message after a failed run, removing the failed attempt first (no duplicate). */
  retry(): Promise<void>;
  decideApproval(decision: ApprovalDecision): Promise<void>;
  /** `answer`: the structured reply (ask_user_answer json) when the user answered with the choice card. */
  answerInput(text: string, answer?: Readonly<Record<string, unknown>>): Promise<void>;
  /**
   * A message typed while a run is busy: steered into the run when the host supports it, otherwise
   * queued and sent after the run completes. When idle it is a normal send.
   */
  steer(text: string, options?: SendOptions): Promise<void>;
  /** Drops a queued message before it is sent. */
  removeQueued(id: string): void;
  /** Cancels the running run; closing the panel must NOT call this. */
  stop(): Promise<void>;
  open(conversationId: string): Promise<void>;
  loadOlderMessages?(beforeApply?: () => void): Promise<boolean>;
  /** Empty, new conversation (no request until the first send). */
  reset(): void;
  listConversations(): Promise<readonly ConversationSummary[]>;
  /** Next page of the history (infinite scroll), null when everything is loaded. Absent: the list is complete. */
  moreConversations?(): Promise<readonly ConversationSummary[] | null>;
  /** Deletes a single conversation and resets state if active. */
  renameConversation(conversationId: string, title: string): Promise<void>;
  deleteConversation(conversationId: string): Promise<void>;
  /** Clears all saved conversation summaries and resets state. */
  clearAllConversations(): Promise<void>;
  /** Cancels a pending scheduled follow-up (Pro host); optional for drivers without schedules. */
  cancelFollowup?(id: string): Promise<void>;
  /** Fetches owner-scoped limit details on demand. Older hosts may have no record. */
  limitDiagnostics?(messageId: string): Promise<import("./limit-diagnostics").LimitDiagnostics | null>;
  /** Fetches measured token usage on demand for the selected conversation. */
  conversationTokenUsage?(conversationId: string): Promise<import("./conversation-usage").ConversationTokenUsage | null>;
  /** Answers of a conversation that came from a partial run (Pro host). */
  partialAnswers?(conversationId: string): Promise<readonly import("./partial-label").PartialAnswer[]>;
  runDiagnosis?(runId: string, signal?: AbortSignal): Promise<import("./run-diagnosis").RunDiagnosis>;
}

export const EMPTY_CHAT: ChatState = Object.freeze({
  conversationId: null,
  messages: [],
  status: "idle",
  approval: null,
  input: null,
  error: null,
});

/** Run states in which the composer should be disabled. */
export const BUSY_STATUSES: readonly RunStatus[] = ["queued", "running", "waiting_for_approval", "waiting_for_input"];

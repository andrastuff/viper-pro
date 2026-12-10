/**
 * Subset of the viper-engine v1 HTTP API used by viper-ui (source of truth:
 * ../viper-engine/artifacts/openapi/v1.json). Kept narrow on purpose: only fields the UI reads.
 */
export type RunStatus = "queued" | "running" | "waiting_for_input" | "waiting_for_approval" | "completed" | "partial" | "failed" | "cancelled";

export interface TextContent { readonly type: "text"; readonly text: string }
export interface JsonContent { readonly type: "json"; readonly data: unknown }
export type ContentBlock = TextContent | JsonContent | { readonly type: "image" | "audio" };

export interface ToolCallView { readonly id: string; readonly name: string; readonly arguments: Readonly<Record<string, unknown>> }

export type PublicMessage =
  | { readonly id: string; readonly role: "user"; readonly content: readonly ContentBlock[] }
  | { readonly id: string; readonly role: "assistant"; readonly content: readonly ContentBlock[]; readonly toolCalls?: readonly ToolCallView[] }
  | { readonly id: string; readonly role: "tool"; readonly toolCallId: string; readonly outcome: "success" | "error" | "unknown"; readonly content: readonly ContentBlock[] };

export interface McpToolRef { readonly connectionId: string; readonly serverId: string; readonly name: string; readonly definitionVersion: string }

export interface ApprovalBinding { readonly runId: string; readonly toolCallId: string; readonly tool: McpToolRef; readonly argumentsDigest: string }

export interface ApprovalView {
  readonly approvalId: string;
  readonly revision: number;
  readonly status: "pending" | "accepted" | "rejected" | "expired" | "superseded" | "consumed";
  readonly proposal: ApprovalBinding;
  readonly arguments: Readonly<Record<string, unknown>>;
  readonly expiresAt: number;
}

export interface RunSnapshot {
  readonly runId: string;
  readonly conversationId: string;
  readonly status: RunStatus;
  readonly revision: number;
  readonly eventCursor?: string;
  readonly lastEventSequence?: number;
  readonly inputQuestion?: string;
  readonly pendingApprovals?: readonly ApprovalView[];
  /** Present when the model delivered an answer, even if the run ended failed/partial. */
  readonly finalMessage?: { readonly id: string };
  readonly reason?: Failure;
}

/** POST /runs/:id/steer: queued for the run's next step; `messageId` arrives later as a user message.completed. */
export interface SteerAccepted extends RunAccepted { readonly messageId: string }

export interface RunAccepted { readonly runId: string; readonly conversationId: string; readonly status: RunStatus; readonly revision: number }

/** GET /api/v1/conversations item: summary only, newest activity first; empty conversations are omitted. */
export interface ConversationSummaryView {
  readonly conversationId: string;
  readonly title?: string;
  readonly messageCount: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}
export interface ConversationPage { readonly items: readonly ConversationSummaryView[]; readonly nextCursor?: string }

/** A follow-up Viper scheduled for itself in this conversation (GET /api/pro/followups). */
export interface ScheduledFollowup {
  readonly id: string;
  readonly conversationId: string;
  /** pending = waiting for its time or for the current run to end; running = its run is executing now. */
  readonly phase: "pending" | "running";
  readonly dueAt: string;
  readonly chainDepth: number;
  readonly prompt: string;
  readonly runId: string | null;
  readonly createdAt: string;
  readonly startedAt: string | null;
}

export interface ConversationSnapshot {
  readonly conversationId: string;
  readonly revision: number;
  readonly title?: string;
  readonly updatedAt: number;
  readonly messages: readonly PublicMessage[];
  readonly nextCursor?: string;
  readonly olderCursor?: string;
  readonly historyCursor?: string;
  /** `firstMessageId`: the run's prompt; its later history is replayed from the run's events. */
  readonly activeRun?: { readonly id: string; readonly status: RunStatus; readonly revision: number; readonly firstMessageId?: string };
}

export interface Failure { readonly code: string; readonly message: string; readonly limit?: string }

/** DurableEvent: only the fields the UI uses; `payload` depends on `type`. */
export interface DurableEvent {
  readonly stepId?: string;
  readonly eventId: string;
  readonly sequence: number;
  readonly runId: string;
  readonly type: string;
  /** Engine clock, epoch ms (used for run/tool durations). */
  readonly occurredAt?: number;
  readonly toolCallId?: string;
  readonly payload: Readonly<Record<string, unknown>>;
}

export interface ApiErrorBody { readonly error: { readonly code: string; readonly message: string; readonly retryable: boolean } }

export interface RateLimitInfo {
  readonly limited: boolean;
  readonly resetAt?: number;
  readonly retryAfterSec?: number;
  readonly exactReset?: boolean;
  readonly remainingPercent?: number;
  readonly reason?: string;
}

export interface QuotaStatus {
  readonly remainingPercent: number;
  readonly resetAt?: number;
}

export interface ModelInfo {
  readonly id: string;
  readonly name: string;
  readonly badge?: string;
  readonly description: string;
  readonly contextWindow?: number;
  readonly isCustom?: boolean;
  readonly rateLimit?: RateLimitInfo;
  readonly quota?: QuotaStatus;
}

export type ModelProviderId = "anthropic" | "gemini" | "openai" | "qwen" | "ollama" | "antigravity" | "chatgpt";

export interface ProviderInfo {
  readonly id: ModelProviderId;
  readonly name: string;
  readonly enabled: boolean;
  readonly disabledReason?: string;
  readonly customModel?: boolean;
  readonly requiresApiKey?: boolean;
  readonly rateLimit?: RateLimitInfo;
  readonly quota?: QuotaStatus;
  readonly models: readonly ModelInfo[];
}

export interface EffortInfo {
  readonly id: "low" | "medium" | "high";
  readonly name: string;
  readonly description: string;
}

export interface ModelCatalogResponse {
  readonly current: {
    readonly provider: ModelProviderId;
    readonly model: string;
    readonly effort: "low" | "medium" | "high";
    readonly contextWindow?: number;
    readonly targetWindow?: number;
  };
  readonly providers: readonly ProviderInfo[];
  readonly efforts: readonly EffortInfo[];
}

export interface SetModelRequest {
  readonly addModels?: readonly string[];
  readonly removeModels?: readonly string[];
  readonly provider?: string;
  readonly model?: string;
  readonly effort?: string;
}

export interface SetModelResponse {
  readonly ok: boolean;
  readonly current: {
    readonly provider: ModelProviderId;
    readonly model: string;
    readonly effort: "low" | "medium" | "high";
  };
}

export interface ModelSyncResponse {
  readonly ok: boolean;
  readonly message: string;
  readonly count?: number;
  readonly catalog: ModelCatalogResponse;
}

export interface ModelConfigResponse {
  readonly config: string;
}

export interface SaveModelConfigResponse {
  readonly ok: boolean;
  readonly message: string;
  readonly catalog: ModelCatalogResponse;
}


import type { EngineClientPort } from "viper-engine";
import type { ApprovalMode } from "../../auth/approval-mode.js";
import type { TelegramDocument, TelegramPort } from "./api.js";
import type { StateStore } from "./state.js";
import type { ActivityOptions } from "./activity.js";
import type { AttachmentTarget } from "./inbound-media.js";
import type { FollowOptions } from "./runs.js";
import type { LiveTextChunk } from "./core-client.js";
import type { LiveRunEvent } from "./live-events.js";
import type { MemoryPort } from "./memory-client.js";
import type { ModelsPort } from "./models.js";
import type { FollowupsPort } from "./schedules.js";
import type { DiscoveredRun } from "./run-discovery.js";

export type TelegramEngineClient = Pick<EngineClientPort, "createConversation" | "startRun" | "run" | "cancel" | "decideApproval" | "submitInput" | "conversation" | "events"> & {
  liveText?(runId: string, signal: AbortSignal, onWake?: (sequence: number) => void,
    onEvent?: (event: LiveRunEvent) => void): AsyncIterable<LiveTextChunk>;
  downloadArtifact?(path: string, signal: AbortSignal): Promise<TelegramDocument | undefined>;
  models?: ModelsPort;
  followups?: FollowupsPort;
  memory?: MemoryPort;
  discoverRun?(conversationId: string, after: number | undefined, signal: AbortSignal): Promise<DiscoveredRun | null>;
};

export interface GatewayDeps extends AttachmentTarget {
  readonly api: TelegramPort;
  readonly client: TelegramEngineClient;
  readonly store: StateStore;
  /** Only these chat ids may use Viper. Required: an empty list refuses everyone (a per-user bot starts empty). */
  readonly allowedChats: ReadonlySet<number>;
  /** Strict access control: only numeric Telegram User IDs in this set are permitted. */
  readonly allowedUsers?: ReadonlySet<number>;
  /** Analyst bots only: every human member of an activated group may ask. Private chats keep the strict list. */
  readonly openGroups?: boolean;
  /** Agents that may propose memories: each proposal becomes a card only the bot's controller can decide. */
  readonly memoryCards?: boolean;
  /** Per-user bots: `/start <code>` from an unpaired private chat. Returns true when the chat is now paired. */
  readonly pair?: (chatId: number, code: string, username?: string) => Promise<boolean>;
  readonly pairUser?: (chatId: number, userId: number, username?: string) => Promise<boolean>;
  readonly maxAutoContinue: number;
  readonly readApprovalMode?: (signal?: AbortSignal) => Promise<ApprovalMode>;
  readonly writeApprovalMode?: (mode: ApprovalMode) => Promise<void>;
  readonly webUrl?: string;
  readonly activity?: ActivityOptions;
  readonly follow?: FollowOptions;
  readonly log?: (event: Record<string, unknown>) => void;
  /** Groups: how long a conversation stays open without a mention after the last message or answer (default 15 min). */
  readonly groupIdleMs?: number;
  readonly now?: () => number;
  /** Poll interval for runs the engine starts in a paired conversation (scheduled follow-ups). Unset or 0 disables. */
  readonly adoptPollMs?: number;
}

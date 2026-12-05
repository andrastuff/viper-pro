import type { EngineClientPort } from "viper-engine";
import type { TelegramPort } from "./api.js";
import type { StateStore } from "./state.js";
import type { FollowOptions } from "./runs.js";

export type TelegramEngineClient = Pick<EngineClientPort, "createConversation" | "startRun" | "run" | "cancel" | "decideApproval" | "submitInput" | "conversation" | "events">;
export interface GatewayDeps {
  readonly api: TelegramPort;
  readonly client: TelegramEngineClient;
  readonly store: StateStore;
  /** Only these chat ids may use Viper. Required: an empty list refuses everyone (a per-user bot starts empty). */
  readonly allowedChats: ReadonlySet<number>;
  /** Strict access control: only numeric Telegram User IDs in this set are permitted. */
  readonly allowedUsers?: ReadonlySet<number>;
  /** Per-user bots: `/start <code>` from an unpaired private chat. Returns true when the chat is now paired. */
  readonly pair?: (chatId: number, code: string, username?: string) => Promise<boolean>;
  /** Auto-pairing when user ID is in allowedUsers */
  readonly pairUser?: (chatId: number, userId: number, username?: string) => Promise<boolean>;
  readonly maxAutoContinue: number;
  readonly follow?: FollowOptions;
  /** Token usage report text for /usage (optional; wired by the supervisor). */
  readonly usage?: () => Promise<string>;
  /** /model: without arg lists models; with arg (`model` or `provider/model`) selects it. Returns the reply text. */
  readonly model?: (choice?: string) => Promise<string>;
  /** Active/pending follow-ups of a conversation (scheduler runs are not started by this gateway). */
  readonly followups?: (conversationId: string) => Promise<readonly { runId: string | null; phase: "pending" | "running"; dueAt: string; prompt: string }[]>;
  readonly log?: (event: Record<string, unknown>) => void;
}

import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { ModelEffort } from "./models.js";

/**
 * Per chat: the Viper conversation it continues, automatic continues used since the last real request, and the run
 * waiting for this chat's answer to Viper's question (the next plain message answers it instead of starting a run).
 */
export interface ChatState {
  conversationId?: string;
  /** Earlier conversations of this chat (/new), oldest first: an agent may look back in these, but not in other chats. */
  pastConversationIds?: string[];
  activeRunId?: string;
  pendingStart?: { readonly key: string; readonly effort?: ModelEffort; readonly deliveredRunIds?: readonly string[] };
  runCursor?: number;
  adoptedRunId?: string;
  deliveredRunIds?: string[];
  autoContinues?: number;
  waitingRunId?: string;
  waitingRevision?: number;
  questionCard?: QuestionCard;
  workingMessageId?: number;
  deliveredParts?: number;
  /** Highest run event sequence whose interim assistant text was already posted (replay guard). */
  deliveredNoteSequence?: number;
  deliveredDocuments?: string[];
  lastTextUpdateId?: number;
  /** Messages received while Viper was busy, oldest first. */
  queue?: QueuedMessage[];
  /** Groups only: until this time (ms) plain messages from allowed senders continue the conversation without a mention. */
  stickyUntil?: number;
  pendingTextAnswer?: { readonly updateId: number; readonly runId: string; readonly revision: number };
  retiredCards?: { readonly messageId: number; readonly text: string }[];
  approvalCards?: Record<string, { readonly messageId: number; readonly revision: number; readonly alwaysOffer?: "account" | "group"; readonly summary?: string;
    /** How many approvals were open when the card was drawn; above one the card carries "Setujui semua". */
    readonly group?: number }>;
  /** A question the model leaked as JSON text, shown with buttons; a tap sends the option label as the next message. */
  leakedAsk?: { readonly messageId: number; readonly options: readonly string[] };
  /** Last "save as skill" offer; `runId` is cleared once tapped, `at` stays for the cooldown. */
  skillOffer?: { readonly at: number; readonly runId?: string; readonly conversationId?: string };
  /** Open "save to memory" cards. `conversationId` marks a card for the memory of that group chat only. */
  memoryOffers?: { readonly key: string; readonly text: string; readonly conversationId?: string }[];
}
/** `key` is the run's idempotency key, so a message replayed after a crash cannot run twice. */
export interface QueuedMessage { readonly key: string; readonly text: string; readonly updateId: number }
export interface QuestionCard {
  readonly key: string;
  readonly messageId: number;
  readonly text: string;
  selected: number[];
}
/** A group the owner activated with /aktifkan. Unregistered groups are ignored without any reply. */
export interface GroupInfo { readonly registeredAt: number; readonly registeredBy: number; readonly title?: string;
  /** Scheduled runs are followed from here on; without it the chat's run cursor predates that and would replay old answers. */
  readonly followsSchedules?: true }
/** Persisted gateway state. `paused` is the kill switch: no new runs until /resume. */
export interface GatewayState { offset: number; paused: boolean; chats: Record<string, ChatState>; groups?: Record<string, GroupInfo> }

/** Where a gateway keeps its state: a JSON file (standalone) or the settings table (per-user bots in core). */
export interface StateStore { load(): Promise<GatewayState>; save(state: GatewayState): Promise<void> }

export function hasOpenCards(chat?: ChatState): boolean {
  return Boolean(chat?.waitingRunId || Object.keys(chat?.approvalCards ?? {}).length);
}

export function parseGatewayState(raw: Partial<GatewayState> | null | undefined): GatewayState {
  return { offset: Number.isInteger(raw?.offset) ? raw!.offset! : 0, paused: raw?.paused === true,
    chats: raw?.chats && typeof raw.chats === "object" ? raw.chats : {},
    ...(raw?.groups && typeof raw.groups === "object" ? { groups: raw.groups } : {}) };
}

export class GatewayStateStore implements StateStore {
  constructor(readonly file: string) {}

  async load(): Promise<GatewayState> {
    try {
      const raw = JSON.parse(await fs.readFile(this.file, "utf8")) as Partial<GatewayState>;
      return parseGatewayState(raw);
    } catch { return parseGatewayState(null); }
  }

  async save(state: GatewayState): Promise<void> {
    await fs.mkdir(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    await fs.writeFile(temp, JSON.stringify(state, null, 2));
    await fs.rename(temp, this.file);
  }
}

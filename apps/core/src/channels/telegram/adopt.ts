import type { ChatState } from "./state.js";
import type { TelegramEngineClient } from "./deps.js";

/** Runs the engine itself starts in a Telegram conversation (scheduled follow-ups) have no gateway follower. */
export const ADOPT_POLL_MS = 4_000;
const SETTLED = new Set(["completed", "partial", "failed", "cancelled"]);

/** Id of a run that is live in the chat's conversation although the gateway did not start it, if any. */
export async function foreignActiveRun(client: TelegramEngineClient, chat: ChatState, signal: AbortSignal): Promise<string | undefined> {
  if (!chat.conversationId || chat.activeRunId) return undefined;
  const view = await client.conversation(chat.conversationId, { limit: 1, signal });
  const run = view.activeRun;
  return run && !SETTLED.has(run.status) ? run.id : undefined;
}

export interface Adopter {
  readonly client: TelegramEngineClient;
  readonly signal: AbortSignal;
  readonly allowed: ReadonlySet<number>;
  readonly paused: () => boolean;
  /** Private, permitted chats only: groups and forbidden users never receive adopted runs. */
  readonly eligible: (chatId: number) => boolean;
  readonly chat: (chatId: number) => ChatState | undefined;
  readonly followed: (runId: string) => boolean;
  readonly persist: () => Promise<void>;
  readonly log: (event: Record<string, unknown>) => void;
  readonly follow: (chatId: number, runId: string) => void;
}

async function adopt(host: Adopter, chatId: number) {
  const chat = host.eligible(chatId) ? host.chat(chatId) : undefined;
  const runId = chat ? await foreignActiveRun(host.client, chat, host.signal).catch(() => undefined) : undefined;
  if (!chat || !runId || chat.activeRunId || host.followed(runId)) return;
  chat.activeRunId = runId;
  delete chat.deliveredParts;
  delete chat.deliveredDocuments;
  await host.persist();
  host.log({ event: "telegram_run_adopted", chatId, runId });
  host.follow(chatId, runId);
}

/** Starts polling; the returned function stops it. */
export function startAdopter(host: Adopter, everyMs: number): () => void {
  let busy = false;
  const tick = async () => {
    if (busy || host.signal.aborted || host.paused()) return;
    busy = true;
    try { for (const chatId of host.allowed) await adopt(host, chatId); } finally { busy = false; }
  };
  const timer = setInterval(() => { void tick(); }, everyMs);
  timer.unref();
  return () => clearInterval(timer);
}

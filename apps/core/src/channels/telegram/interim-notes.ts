import { setTimeout as delay } from "node:timers/promises";
import { TelegramApiError, type SendOptions, type TelegramPort } from "./api.js";
import type { LiveRunEvent } from "./live-events.js";
import { richChunks, type RichPart } from "./markdown.js";
import { extractLeakedAsk } from "./leaked-ask.js";
import type { ChatState } from "./state.js";

const MAX_NOTE = 3_500;
const SETTLE_MS = 5_000;
const RETRY_MS = 3_000;
const MAX_RETRY_MS = 30_000;

interface NotesContext {
  readonly api: TelegramPort;
  readonly chat: ChatState;
  readonly chatId: number;
  readonly current: () => boolean;
  readonly persist: () => Promise<void>;
}

/**
 * Text the model writes between tool calls goes to the chat as silent messages, like the web transcript.
 * The final answer (an assistant message without tool calls) is never sent here. The sequence high-water mark is
 * persisted so a reconnect or gateway restart that replays the run does not post the same note twice.
 */
export class InterimNotes {
  private chain: Promise<void> = Promise.resolve();
  private last: string | undefined;
  /** In-memory mark of notes already queued, so a replay during an in-flight send does not queue them twice. */
  private queued = 0;

  constructor(private readonly ctx: NotesContext) {}

  observe(event: LiveRunEvent) {
    if (event.type !== "assistant" || event.toolCalls.length === 0) return;
    const { chat } = this.ctx;
    if (event.sequence <= Math.max(chat.deliveredNoteSequence ?? 0, this.queued)) return;
    this.queued = event.sequence;
    const text = event.text.trim();
    const sequence = event.sequence;
    this.chain = this.chain.then(() => this.deliver(text, sequence)).catch(() => undefined);
  }

  /** True when the final answer only repeats the last note already shown in this chat. */
  repeats(text: string) { return this.last !== undefined && this.last === text.trim(); }

  /** Waits briefly for notes in flight so they land before the answer, approval card or question. */
  settle() { return Promise.race([this.chain, delay(SETTLE_MS, undefined, { ref: false })]); }

  /** Sends one note with a single retry for transient errors; the persisted mark only advances after delivery. */
  private async deliver(text: string, sequence: number) {
    if (text) {
      try { await this.send(text); }
      catch (error) {
        if (error instanceof TelegramApiError && error.status === 400) throw error;
        await delay(retryDelay(error), undefined, { ref: false });
        await this.send(text);
      }
    }
    this.ctx.chat.deliveredNoteSequence = Math.max(this.ctx.chat.deliveredNoteSequence ?? 0, sequence);
    await this.ctx.persist();
  }

  private async send(text: string) {
    if (!this.ctx.current()) return;
    const bounded = text.length > MAX_NOTE ? `${text.slice(0, MAX_NOTE).replace(/[\uD800-\uDBFF]$/u, "")}…` : text;
    // A question leaked as JSON in a progress note is hidden; the final answer turns it into buttons.
    const shown = extractLeakedAsk(bounded).text;
    for (const part of shown ? richChunks(shown) : []) {
      if (!this.ctx.current()) return;
      await sendRich(this.ctx.api, this.ctx.chatId, part, { silent: true });
    }
    this.last = text;
  }
}

/** Honors Telegram's retry_after hint on 429 when present, bounded so a note never stalls the run for long. */
function retryDelay(error: unknown) {
  const seconds = error instanceof TelegramApiError ? (error as { retryAfter?: unknown }).retryAfter : undefined;
  return typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
    ? Math.min(seconds * 1000, MAX_RETRY_MS) : RETRY_MS;
}

/** Sends formatted; if Telegram rejects the entities (400) the same part goes out as readable plain text. */
export async function sendRich(api: TelegramPort, chatId: number, part: RichPart, options?: SendOptions) {
  const plain = (text: string) => options ? api.send(chatId, text, undefined, options) : api.send(chatId, text);
  if (!part.entities.length) { await plain(part.text); return; }
  try { await api.send(chatId, part.text, undefined, { ...options, entities: part.entities }); }
  catch (error) {
    if (!(error instanceof TelegramApiError) || error.status !== 400) throw error;
    // Send the rendered text, not the source Markdown: `raw` still carries **bold** and `code`, which the user then
    // reads as literal asterisks. Losing formatting is acceptable; losing readability is not (observed 2026-12-17).
    await plain(part.text);
  }
}

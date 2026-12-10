import type { ContentBlock, EngineClientPort } from "viper-engine";

/**
 * Text channels (Telegram) for Viper's structured question (PLAN-ASK-USER P3). The engine keeps the question as a json
 * block `viper_ask_user_v1` in the asking assistant message; its text part already lists the options as "1. Label …".
 * A reply like "2", "1,3" or "1 tanpa restart" becomes an `ask_user_answer` (the engine validates it again); anything
 * else stays plain text so the channel can enforce the question's free-text setting. Mirrors apps/ui/src/lib/ask-user.
 */
export const ASK_REPLY_HINT = "Balas dengan nomor pilihan (mis. 1 atau 1,3) atau tulis jawaban Anda.";

export interface AskOption { readonly id: string; readonly label: string }
export interface AskRequest { readonly options: readonly AskOption[]; readonly multiSelect: boolean; readonly allowFreeText: boolean }
type Block = { readonly type: string; readonly text?: string; readonly data?: unknown };
type Message = { readonly role: string; readonly content: readonly Block[] };
type Conversations = Pick<EngineClientPort, "conversation">;

function option(value: unknown): AskOption | undefined {
  const item = value as Record<string, unknown> | null;
  const id = typeof item?.id === "string" ? item.id : undefined, label = typeof item?.label === "string" ? item.label : undefined;
  return id && label ? { id, label } : undefined;
}

/** The structured question in a message's content, if any. Only what reply mapping needs is kept. */
export function askRequestIn(content: readonly Block[]): AskRequest | undefined {
  for (const block of content) {
    const data = block.type === "json" ? block.data as Record<string, unknown> | null : null;
    if (!data || data.kind !== "viper_ask_user_v1" || typeof data.question !== "string") continue;
    const raw = Array.isArray(data.options) ? data.options : [];
    const options = raw.map(option).filter((item): item is AskOption => item !== undefined);
    if (options.length !== raw.length) return undefined;
    return { options, multiSelect: data.multiSelect === true && options.length > 0, allowFreeText: data.allowFreeText !== false };
  }
  return undefined;
}

/** The open question of a conversation: the last assistant message (messages are paged oldest first). */
export async function pendingAskRequest(client: Conversations, conversationId: string): Promise<AskRequest | undefined> {
  let last: Message | undefined, cursor: string | undefined;
  for (let page = 0; page < 50; page += 1) {
    const view = await client.conversation(conversationId, { limit: 100, ...(cursor ? { cursor } : {}) });
    const messages = view.messages as readonly Message[];
    last = [...messages].reverse().find(message => message.role === "assistant") ?? last;
    if (!view.nextCursor) break;
    cursor = view.nextCursor;
  }
  return last ? askRequestIn(last.content) : undefined;
}

/** "2", "1,3", "1 dan 3", "2 tanpa restart": the option numbers at the start and the rest as a note. */
function numbered(text: string): { numbers: number[]; note: string } | undefined {
  const match = /^\s*(\d{1,2}(?:\s*(?:,|dan|and|&|\+|\s)\s*\d{1,2})*)(?:[\s.):-]+(.*))?$/is.exec(text);
  if (!match) return undefined;
  const numbers = [...new Set(match[1]!.match(/\d+/g)!.map(Number))];
  return { numbers, note: (match[2] ?? "").trim() };
}

/** A reply mapped to an answer the engine accepts, or undefined to send it as plain text. */
export function replyAnswer(request: AskRequest, text: string): { readonly selected: readonly string[]; readonly freeText: string } | undefined {
  const parsed = request.options.length > 0 ? numbered(text) : undefined;
  if (!parsed) return undefined;
  const picked = parsed.numbers.map(number => request.options[number - 1]);
  if (picked.some(item => item === undefined)) return undefined;
  if (!request.multiSelect && picked.length > 1) return undefined;
  if (parsed.note && !request.allowFreeText) return undefined;
  return { selected: picked.map(item => item!.id), freeText: parsed.note };
}

/** Input content for a reply: readable text (option labels + note) plus the answer json when the reply maps to options. */
export function replyContent(request: AskRequest | undefined, text: string): ContentBlock[] {
  const answer = request ? replyAnswer(request, text) : undefined;
  if (!request || !answer) return [{ type: "text", text }];
  const labels = answer.selected.map(id => request.options.find(item => item.id === id)!.label).join(", ");
  const readable = answer.freeText ? `${labels}\nCatatan: ${answer.freeText}` : labels;
  return [{ type: "text", text: readable },
    { type: "json", data: { kind: "ask_user_answer", selected: [...answer.selected], ...(answer.freeText ? { freeText: answer.freeText } : {}) } }];
}

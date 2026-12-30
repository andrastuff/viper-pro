import { randomUUID } from "node:crypto";
import type { TelegramCallback, TelegramPort } from "./api.js";
import type { TelegramEngineClient } from "./deps.js";
import type { ArtifactRun } from "./documents.js";
import type { ChatState } from "./state.js";

const SUGGEST = "viper_memory_suggest", PREFIX = "mem:", MAX_OPEN = 20;

export const isMemoryCallback = (data: string | undefined) => Boolean(data?.startsWith(PREFIX));

type Fields = Record<string, unknown>;
const record = (value: unknown): Fields | undefined => value !== null && typeof value === "object" && !Array.isArray(value) ? value as Fields : undefined;
const list = (value: unknown): readonly unknown[] => Array.isArray(value) ? value : [];

const suggestionCalls = (message: Fields) => message.role === "assistant" ? list(message.toolCalls).map(record).filter(call => call?.name === SUGGEST).map(call => call!.id) : [];
function blockText(value: unknown): string {
  const block = record(value), text = block?.type === "json" ? record(block.data)?.text : undefined;
  return typeof text === "string" ? text.trim() : "";
}

/** Only results paired to the engine's own suggestion tool count: data from any other tool may carry the same shape. */
function collect(message: Fields, calls: Set<unknown>, texts: Set<string>) {
  for (const id of suggestionCalls(message)) calls.add(id);
  if (message.role !== "tool" || message.outcome !== "success" || !calls.has(message.toolCallId)) return;
  for (const text of list(message.content).map(blockText)) if (text) texts.add(text);
}

/** What the agent proposed to remember in one run. Nothing is stored by the proposal itself. */
export async function suggestedMemories(client: Pick<TelegramEngineClient, "events">, run: ArtifactRun, signal: AbortSignal): Promise<string[]> {
  const calls = new Set<unknown>(), texts = new Set<string>();
  if (!(run.lastEventSequence > 0)) return [];
  for await (const { event } of client.events(run.runId, { signal })) {
    if (event.type === "message.completed" && event.runId === run.runId) collect(record((event.payload as Fields).message) ?? {}, calls, texts);
    if (event.sequence >= run.lastEventSequence) break;
  }
  return [...texts].slice(0, 5);
}

interface Offer {
  readonly client: TelegramEngineClient; readonly api: TelegramPort; readonly chat: ChatState; readonly chatId: number;
  readonly signal: AbortSignal; readonly memoryCards?: boolean | undefined; readonly group?: boolean | undefined;
  persist(): Promise<void>;
}

/** One card per proposal, after the answer. Best effort: a failure never undoes the delivered answer. */
export async function offerMemories(offer: Offer, run: ArtifactRun) {
  const { chat, chatId, api, client } = offer;
  if (!offer.memoryCards || !client.memory) return;
  try {
    for (const text of await suggestedMemories(client, run, AbortSignal.any([offer.signal, AbortSignal.timeout(12_000)]))) {
      const key = randomUUID();
      // Inside a group the note belongs to that group only: any member who may use the bot decides it.
      const conversationId = offer.group === true ? chat.conversationId : undefined;
      chat.memoryOffers = [...chat.memoryOffers ?? [], { key, text, ...(conversationId ? { conversationId } : {}) }].slice(-MAX_OPEN);
      await offer.persist();
      await api.send(chatId, conversationId
        ? `🧠 Simpan ke memori grup ini?\n\n${text}\n\nBerlaku hanya di grup ini. Semua anggota grup boleh memutuskan.`
        : `🧠 Simpan ke memori agen?\n\n${text}\n\nBerlaku di semua chat agen ini, termasuk grup. Hanya pengendali bot yang bisa memutuskan.`,
        [[{ text: "💾 Simpan", callback_data: `${PREFIX}s:${key}` }, { text: "Tolak", callback_data: `${PREFIX}r:${key}` }]]);
    }
  } catch { /* the answer is already delivered */ }
}

interface Decision {
  readonly api: TelegramPort; readonly client: TelegramEngineClient; readonly chat: ChatState; readonly chatId: number;
  readonly signal: AbortSignal; readonly controller: boolean; readonly member: boolean; persist(): Promise<void>;
}

/** The text comes from the stored card, never from the tap. The key doubles as request id, so a repeated tap saves once. */
export async function decideMemory(query: TelegramCallback, { api, client, chat, chatId, signal, controller, member, persist }: Decision) {
  const [, action, key] = query.data!.split(":"), offer = chat.memoryOffers?.find(item => item.key === key);
  if (!offer || !client.memory) return api.answer(query.id, "Usulan ini sudah tidak berlaku.");
  const scoped = offer.conversationId !== undefined;
  // A group's own memory is decided by its members; an account-wide note stays controller-only.
  if (scoped ? !member : !controller) {
    return api.answer(query.id, scoped ? "Hanya anggota grup ini yang bisa memutuskan memori grup." : "Hanya pengendali bot yang bisa memutuskan memori.");
  }
  if (action === "s") {
    try { await client.memory.save(offer.text, offer.key, signal, offer.conversationId); }
    catch { return api.answer(query.id, "Memori gagal disimpan. Coba ketuk lagi."); }
  }
  chat.memoryOffers = chat.memoryOffers!.filter(item => item.key !== key);
  await persist();
  const [toast, title] = action === "s"
    ? ["Tersimpan.", scoped ? "✅ Tersimpan di memori grup ini" : "✅ Tersimpan di memori agen"]
    : ["Ditolak.", "✖️ Tidak disimpan"];
  await api.answer(query.id, toast!);
  if (query.message) await api.edit(chatId, query.message.message_id, `${title}\n\n${offer.text}`);
}

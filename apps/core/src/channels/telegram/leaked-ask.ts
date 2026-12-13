import type { InlineButton, TelegramCallback, TelegramPort } from "./api.js";
import type { ChatState } from "./state.js";

/**
 * Guard for a structured question the model wrote as TEXT instead of calling viper_ask_user: Telegram would show raw JSON
 * (`{"kind":"viper_ask_user_v1", …}`). The JSON is cut out of the message; a well-formed one becomes a question with
 * option buttons (a tap sends that option as the next message), a broken one is simply hidden.
 */
export interface LeakedAsk { readonly question: string; readonly options: readonly { readonly label: string; readonly description?: string }[] }
const KIND = "viper_ask_user_v1";
const MAX_OPTIONS = 6;

/** End index (exclusive) of the JSON object starting at `start`, string- and escape-aware; undefined when unbalanced. */
function objectEnd(text: string, start: number): number | undefined {
  let depth = 0, inString = false, escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === "\"") inString = false;
      continue;
    }
    if (ch === "\"") inString = true;
    else if (ch === "{") depth += 1;
    else if (ch === "}" && --depth === 0) return i + 1;
  }
  return undefined;
}

function parseAsk(raw: string): LeakedAsk | undefined {
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    if (data?.kind !== KIND || typeof data.question !== "string" || !data.question.trim()) return undefined;
    const options = (Array.isArray(data.options) ? data.options : []).flatMap(item => {
      const option = item as Record<string, unknown> | null;
      if (typeof option?.label !== "string" || !option.label.trim()) return [];
      return [{ label: option.label.trim(), ...(typeof option.description === "string" && option.description.trim() ? { description: option.description.trim() } : {}) }];
    }).slice(0, MAX_OPTIONS);
    return { question: data.question.trim(), options };
  } catch { return undefined; }
}

/** The text without any leaked question JSON, and the first well-formed question found (if any). */
export function extractLeakedAsk(text: string): { readonly text: string; readonly ask?: LeakedAsk } {
  if (!text.includes(KIND)) return { text };
  let out = "", cursor = 0, ask: LeakedAsk | undefined;
  for (let start = text.indexOf("{"); start !== -1; start = text.indexOf("{", start + 1)) {
    if (start < cursor) continue;
    const end = objectEnd(text, start);
    const raw = end === undefined ? text.slice(start) : text.slice(start, end);
    if (!raw.includes(KIND)) continue;
    out += text.slice(cursor, start);
    ask ??= parseAsk(raw);
    cursor = end ?? text.length;
    if (end === undefined) break;
  }
  out += text.slice(cursor);
  // A dangling header line ("Restart") left by the model right before the JSON adds nothing once the question is shown.
  const cleaned = out.replace(/[ \t]+$/gm, "").replace(/\n{3,}/g, "\n\n").trim();
  return { text: cleaned, ...(ask ? { ask } : {}) };
}

export const LEAKED_ASK_CALLBACK = /^lq:([0-5])$/;
export const isLeakedAskCallback = (data?: string) => LEAKED_ASK_CALLBACK.test(data ?? "");

/** Treat an accepted leaked option as the next message and retire its buttons before starting. */
export async function answerLeakedAsk(api: TelegramPort, query: TelegramCallback, chat: ChatState, busy: boolean,
  persist: () => Promise<unknown>) {
  const card = chat.leakedAsk, message = query.message;
  if (!message || !card || card.messageId !== message.message_id) {
    await api.answer(query.id, "Pertanyaan ini sudah dijawab atau kedaluwarsa.");
    return undefined;
  }
  const label = card.options[Number(LEAKED_ASK_CALLBACK.exec(query.data ?? "")?.[1])];
  if (!label || busy) {
    await api.answer(query.id, label ? "Viper masih bekerja. Coba lagi setelah selesai." : "Pertanyaan ini sudah dijawab atau kedaluwarsa.");
    return undefined;
  }
  delete chat.leakedAsk;
  await persist();
  await api.answer(query.id, label.slice(0, 190)).catch(() => undefined);
  await api.edit(message.chat.id, card.messageId, `${message.text ?? "❓"}\n\n✔️ Dipilih: ${label}`, []).catch(() => undefined);
  return label;
}

export function leakedAskCard(ask: LeakedAsk): { text: string; buttons?: InlineButton[][] } {
  const lines = ask.options.map((option, i) => `${i + 1}. ${option.label}${option.description ? ` — ${option.description}` : ""}`);
  const hint = ask.options.length ? "Pilih dengan tombol, atau ketik jawaban Anda." : "Ketik jawaban Anda.";
  const text = [`❓ ${ask.question}`, ...lines, hint].join("\n");
  if (!ask.options.length) return { text };
  return { text, buttons: ask.options.map((option, i) => [{ text: option.label.slice(0, 64), callback_data: `lq:${i}` }]) };
}

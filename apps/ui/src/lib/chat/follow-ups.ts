import type { ChatMessage } from "./types";

type Lang = "id" | "en";

const MAX_SUGGESTIONS = 5;
const EDIT_TOOL = /^(os_file_(?:write|edit)|os_git_)/;
const YES_NO_ID = /\b(mau saya|apakah|perlu saya|bisa saya|boleh saya|ingin saya|haruskah|sebaiknya saya)\b[^?\n]*\?\s*$/i;
const YES_NO_EN = /\b(want me to|shall i|should i|would you like|do you want|can i|may i)\b[^?\n]*\?\s*$/i;
const ENGLISH_HINT = /\b(the|and|you|your|this|that|with|here|can|will)\b/gi;
const INDONESIAN_HINT = /\b(yang|dan|untuk|dengan|ini|itu|saya|kamu|tidak|bisa|sudah|akan)\b/gi;

function languageOf(text: string, fallback: Lang): Lang {
  const en = text.match(ENGLISH_HINT)?.length ?? 0;
  const id = text.match(INDONESIAN_HINT)?.length ?? 0;
  if (en === id) return fallback;
  return id > en ? "id" : "en";
}

/** Plain text of a reply: code blocks and inline code are dropped so file names do not look like options. */
function prose(text: string): string {
  return text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`]*`/g, " ").trim();
}

function lastAssistant(messages: readonly ChatMessage[]): ChatMessage | null {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (message.role === "assistant" && !message.streaming && (message.text.trim() !== "" || message.tools.length > 0)) return message;
    if (message.role === "user") return null; // the user already replied: nothing to follow up
  }
  return null;
}

/** The numbers of a numbered list ("1.", "2.") that appear as line starts: the options Viper offered. */
function numberedOptions(text: string): readonly number[] {
  const numbers = [...text.matchAll(/^\s*(\d{1,2})[.)]\s+\S/gm)].map((match) => Number(match[1]));
  return numbers.length >= 2 ? numbers : [];
}

/** "Saya sarankan nomor 1 dan 2" / "I recommend options 1 and 2" → "1 dan 2". */
function recommendedNumbers(text: string, lang: Lang): string | null {
  const match = /(?:sarankan|rekomendasi(?:kan)?|recommend|suggest)[^.\n]*?(?:nomor|no\.?|opsi|option|numbers?)\s*(\d{1,2}(?:\s*(?:,|dan|and|&|\+)\s*\d{1,2})*)/i.exec(text);
  if (!match) return null;
  const parts = match[1]!.split(/\s*(?:,|dan|and|&|\+)\s*/).filter(Boolean);
  if (parts.length === 1) return parts[0]!;
  const head = parts.slice(0, -1).join(", ");
  return `${head} ${lang === "id" ? "dan" : "and"} ${parts.at(-1)}`;
}

function question(text: string): boolean {
  const tail = text.trim().split(/\n/).filter((line) => line.trim() !== "").at(-1) ?? "";
  return YES_NO_ID.test(tail) || YES_NO_EN.test(tail);
}

function unique(items: readonly string[]): string[] {
  return [...new Set(items.filter((item) => item.trim() !== ""))];
}

/**
 * Prompts the user is likely to type next, from the latest finished reply: an answer to its closing question, a pick
 * among the options it listed, or a natural next step (commit after file changes, verify after tests). Plain heuristics,
 * no model call. Empty when there is nothing to follow up (new chat, or the user already answered): callers fall back
 * to the generic examples.
 */
export function followUpSuggestions(messages: readonly ChatMessage[], uiLanguage: Lang = "id"): readonly string[] {
  const reply = lastAssistant(messages);
  if (!reply) return [];
  const text = prose(reply.text);
  const lang = languageOf(text, uiLanguage);
  const id = lang === "id";
  const out: string[] = [];

  const recommended = recommendedNumbers(text, lang);
  if (recommended) out.push(id ? `Kerjakan nomor ${recommended}` : `Go ahead with ${recommended}`);
  if (question(text)) out.push(id ? "Ya, kerjakan" : "Yes, go ahead", id ? "Tidak, jangan dulu" : "No, not now");

  const options = numberedOptions(text);
  if (options.length > 0) {
    out.push(id ? `Kerjakan nomor ${options[0]}` : `Go with option ${options[0]}`);
    out.push(id ? "Kerjakan semuanya" : "Do all of them");
  }

  const changedFiles = reply.tools.some((tool) => tool.status !== "failed" && EDIT_TOOL.test(tool.name));
  if (changedFiles) out.push(id ? "Jalankan test untuk memastikan" : "Run the tests to make sure", id ? "Commit dan push perubahan ini" : "Commit and push these changes");
  if (reply.tools.some((tool) => tool.status === "failed")) out.push(id ? "Coba perbaiki error tadi" : "Try to fix that error");

  if (text.length > 600) out.push(id ? "Rangkum jawaban di atas" : "Summarize the answer above");
  out.push(id ? "Jelaskan lebih detail" : "Explain in more detail", id ? "Apa langkah selanjutnya?" : "What should I do next?");
  return unique(out).slice(0, MAX_SUGGESTIONS);
}

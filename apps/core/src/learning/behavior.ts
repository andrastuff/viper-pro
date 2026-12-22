/**
 * Auto-Behavior & Preference Learner: mines the caller's OWN chat messages for recurring habits and proposes
 * durable preferences. Pure functions over message rows; nothing is saved here. The agent turns a candidate into a
 * viper_memory_suggest card and only the user's click stores it (engine user memory stays user-asserted).
 *
 * Every candidate needs repeated evidence across separate conversations, so one-off requests never become habits.
 */
import { redactSecrets } from "../conversations/text.js";

export interface UserMessageRow { readonly conversationId: string; readonly at: number; readonly text: string }

export interface BehaviorCandidate {
  readonly id: string;
  /** Proposed preference text, ready for viper_memory_suggest. */
  readonly text: string;
  readonly reason: string;
  readonly messages: number;
  readonly conversations: number;
  /** Share of analysed messages that show the habit (0..1). */
  readonly share: number;
  readonly confidence: "high" | "medium";
  readonly examples: readonly string[];
  readonly alreadySaved: boolean;
}

export interface BehaviorReport {
  readonly analysedMessages: number;
  readonly analysedConversations: number;
  readonly candidates: readonly BehaviorCandidate[];
  readonly note: string;
}

const RUN_CONTEXT = /<viper_run_context>[\s\S]*?<\/viper_run_context>/g;
const HANDOFF = /\[KONTEKS LANJUTAN\][\s\S]*?\[\/KONTEKS LANJUTAN\]/g;
const ATTACHMENT = /\[File lampiran tersimpan di workspace: input\/[^\]]+\]/g;
/** Viper writes these itself (scheduled follow-ups); they are not the user's words. */
const SELF_AUTHORED = /^\s*\[Lanjutan terjadwal/;

export interface CleanMessage { readonly conversationId: string; readonly text: string; readonly attachments: number }

/** Strips Viper-injected blocks so only what the user typed is analysed. */
export function cleanUserMessage(row: UserMessageRow): CleanMessage | null {
  const raw = row.text.replace(RUN_CONTEXT, " ");
  const afterHandoff = raw.replace(HANDOFF, " ");
  if (SELF_AUTHORED.test(afterHandoff)) return null;
  const attachments = (afterHandoff.match(ATTACHMENT) ?? []).length;
  const text = afterHandoff.replace(ATTACHMENT, " ").replace(/\s+/g, " ").trim();
  if (!text && !attachments) return null;
  return { conversationId: row.conversationId, text, attachments };
}

const ID_WORDS = new Set(("yang dan di ke dari untuk ini itu apa apakah saya anda kita kami tidak sudah bisa ada jika lagi gas lanjut " +
  "kerjakan dengan agar atau juga masih belum harus tolong coba bagaimana kenapa mengapa jadi kalau sama buat pakai dulu").split(" "));
const EN_WORDS = new Set(("the is are what how please can you and with this that it for of to do does why should would could " +
  "will make use").split(" "));

/** "id" | "en" | null (too short or mixed). */
export function detectLanguage(text: string): "id" | "en" | null {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  let id = 0, en = 0;
  for (const word of words) { if (ID_WORDS.has(word)) id += 1; if (EN_WORDS.has(word)) en += 1; }
  if (id + en === 0) return null;
  if (id > en) return "id";
  if (en > id) return "en";
  return null;
}

interface Detector {
  readonly id: string;
  readonly text: string;
  readonly reason: string;
  readonly matches: (message: CleanMessage) => boolean;
  readonly minMessages: number;
  readonly minConversations: number;
  /** Matched against saved notes: when one already covers the habit, it is not proposed again. */
  readonly savedCovers: RegExp;
}

const GO_AHEAD = /^(?:ya[, ]+)?(?:gas+|lanjut(?:kan)?|lanjutkan|kerjakan|gas(?:s)? (?:lanjut|kerjakan|coba|terus)|lanjut gas|go|next|oke? (?:lanjut|gas)|sip (?:lanjut|gas)|nice[, ]+(?:lanjut|gas))(?:\s+(?:aja|saja|dong|ya|lagi))?[\s.!]*$/i;

const DETECTORS: readonly Detector[] = [
  {
    id: "go-ahead-short-replies",
    text: "Balasan singkat seperti \"gas\", \"lanjut\", atau \"kerjakan\" berarti setuju: langsung kerjakan langkah berikutnya yang sudah diusulkan tanpa bertanya ulang.",
    reason: "Pengguna berulang kali menyetujui usulan hanya dengan balasan satu-dua kata.",
    matches: message => GO_AHEAD.test(message.text),
    minMessages: 4, minConversations: 2,
    savedCovers: /\b(gas|lanjut)\b/i,
  },
  {
    id: "commit-and-push",
    text: "Setelah perubahan kode lulus typecheck dan test terkait, langsung commit dan push ke origin/main kecuali diminta lain.",
    reason: "Pengguna rutin meminta commit dan push setelah pekerjaan selesai.",
    matches: message => /\b(commit|push)\b/i.test(message.text),
    minMessages: 3, minConversations: 2,
    savedCovers: /\b(commit|push)\b/i,
  },
  {
    id: "verify-with-evidence",
    text: "Sebelum menyatakan selesai, jalankan typecheck/test yang relevan dan laporkan bukti (jumlah lulus/gagal) serta apa yang belum teruji.",
    reason: "Pengguna sering meminta audit, pengujian, atau kepastian bahwa hasilnya stabil dan bebas bug.",
    matches: message => /\b(audit|pastikan|test|tes|uji|verifikasi|bebas bug|stabil|berhasil\/bermanfaat)\b/i.test(message.text),
    minMessages: 3, minConversations: 2,
    savedCovers: /\b(test|tes|uji|verifikasi|bukti)\b/i,
  },
  {
    id: "restart-and-live-test",
    text: "Jika perubahan menyentuh core atau UI yang sedang berjalan, restart layanan bila perlu lalu uji ulang secara live sebelum melapor.",
    reason: "Pengguna berulang kali meminta restart lalu pengujian langsung setelah perubahan.",
    matches: message => /\brestart\b/i.test(message.text),
    minMessages: 3, minConversations: 2,
    savedCovers: /\brestart\b/i,
  },
  {
    id: "screenshot-bug-reports",
    text: "Pengguna sering melaporkan masalah lewat screenshot di input/; periksa gambar terlampir dan log terkait sebelum menebak penyebab.",
    reason: "Banyak laporan masalah dikirim sebagai lampiran gambar.",
    matches: message => message.attachments > 0,
    minMessages: 3, minConversations: 2,
    savedCovers: /\b(screenshot|tangkapan layar|gambar|lampiran)\b/i,
  },
];

const LANGUAGE_MIN_MESSAGES = 8;
const LANGUAGE_MIN_SHARE = 0.75;

function example(text: string): string {
  const flat = redactSecrets(text).replace(/\s+/g, " ").trim();
  return flat.length > 80 ? `${flat.slice(0, 79)}…` : flat;
}

function confidence(conversations: number, share: number): "high" | "medium" {
  return conversations >= 3 && share >= 0.1 ? "high" : "medium";
}

function languageCandidate(messages: readonly CleanMessage[], saved: readonly string[]): BehaviorCandidate | null {
  const labelled = messages.map(message => ({ message, lang: detectLanguage(message.text) })).filter(item => item.lang !== null);
  if (labelled.length < LANGUAGE_MIN_MESSAGES) return null;
  const id = labelled.filter(item => item.lang === "id");
  const share = id.length / labelled.length;
  if (share < LANGUAGE_MIN_SHARE) return null;
  const conversations = new Set(id.map(item => item.message.conversationId)).size;
  return {
    id: "language-indonesian",
    text: "Selalu jawab dalam Bahasa Indonesia yang ringkas, kecuali pengguna menulis dalam bahasa lain.",
    reason: `${Math.round(share * 100)}% pesan pengguna yang terdeteksi bahasanya ditulis dalam Bahasa Indonesia.`,
    messages: id.length, conversations, share: round(share), confidence: share >= 0.9 && conversations >= 3 ? "high" : "medium",
    examples: id.slice(0, 2).map(item => example(item.message.text)),
    alreadySaved: saved.some(note => /bahasa indonesia|indonesian/i.test(note)),
  };
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** Ranked, evidence-backed habit candidates from the user's own messages. */
export function behaviorCandidates(rows: readonly UserMessageRow[], savedNotes: readonly string[] = [], limit = 6): BehaviorReport {
  const messages = rows.map(cleanUserMessage).filter((message): message is CleanMessage => message !== null);
  const total = messages.length;
  const found: BehaviorCandidate[] = [];
  const language = languageCandidate(messages, savedNotes);
  if (language) found.push(language);
  for (const detector of DETECTORS) {
    const hits = messages.filter(detector.matches);
    const conversations = new Set(hits.map(hit => hit.conversationId)).size;
    if (hits.length < detector.minMessages || conversations < detector.minConversations) continue;
    const share = total ? hits.length / total : 0;
    found.push({
      id: detector.id, text: detector.text, reason: detector.reason, messages: hits.length, conversations,
      share: round(share), confidence: confidence(conversations, share),
      examples: hits.filter(hit => hit.text).slice(0, 2).map(hit => example(hit.text)),
      alreadySaved: savedNotes.some(note => detector.savedCovers.test(note)),
    });
  }
  const ranked = found.sort((a, b) => Number(a.alreadySaved) - Number(b.alreadySaved)
    || Number(b.confidence === "high") - Number(a.confidence === "high") || b.conversations - a.conversations || b.messages - a.messages);
  return {
    analysedMessages: total,
    analysedConversations: new Set(messages.map(message => message.conversationId)).size,
    candidates: ranked.slice(0, limit),
    note: "Candidates are only proposals drawn from the user's own messages. Offer them via viper_memory_suggest (one card per preference); "
      + "nothing is saved until the user approves the card. Skip candidates with alreadySaved=true.",
  };
}

/** One short proactive line, or none when every habit is already saved or nothing repeats. */
export function behaviorHintLine(report: BehaviorReport): string | undefined {
  const open = report.candidates.filter(candidate => !candidate.alreadySaved && candidate.confidence === "high");
  if (!open.length) return undefined;
  const names = open.slice(0, 3).map(candidate => candidate.id).join(", ");
  return `- [preference] ${open.length} recurring habits not yet saved (${names}). At the end of the answer, if it does not disturb the task, `
    + "call behavior_learning_candidates and offer them via viper_memory_suggest (the user approves).";
}

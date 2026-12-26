import type { TelegramCallback, TelegramPort } from "./api.js";
import type { TelegramEngineClient } from "./deps.js";
import type { ChatState } from "./state.js";

/** A run with this many finished tool calls is worth keeping as a procedure. */
export const SKILL_OFFER_MIN_TOOLS = 15;
export const SKILL_OFFER_COOLDOWN_MS = 24 * 3_600_000;
const PREFIX = "skill:";
export const SKILL_OFFER_PROMPT = "Jadikan cara kerja tugas yang baru selesai di percakapan ini sebuah skill yang bisa dipakai ulang. "
  + "Cek skill_list dulu: kalau sudah ada yang mirip, perbarui dengan skill_patch; kalau belum, usulkan dengan skill_propose. "
  + "Jangan memasukkan kata sandi, token, atau data pribadi. Kalau cara kerjanya tidak layak dipakai ulang, katakan saja dan jangan buat.";

interface Offer {
  readonly client: TelegramEngineClient;
  readonly api: TelegramPort;
  readonly chat: ChatState;
  readonly chatId: number;
  readonly signal: AbortSignal;
  persist(): Promise<void>;
  now?(): number;
}

async function finishedTools(offer: Offer, runId: string, lastSequence: number) {
  let count = 0;
  const signal = AbortSignal.any([offer.signal, AbortSignal.timeout(5_000)]);
  for await (const { event } of offer.client.events(runId, { signal })) {
    if (event.type === "tool.completed") count += 1;
    if (event.sequence >= lastSequence) break;
  }
  return count;
}

// Every finished tool call leaves at least two events, so shorter runs are skipped without replaying them.
function worthChecking({ chat, chatId }: Offer, status: string, lastSequence: number, now: number) {
  if (status !== "completed" || lastSequence < 2 * SKILL_OFFER_MIN_TOOLS) return false;
  if (chatId < 0 || !chat.conversationId || chat.queue?.length) return false;
  return !chat.skillOffer || now - chat.skillOffer.at >= SKILL_OFFER_COOLDOWN_MS;
}

/** Offers one tap to turn a long, successful private-chat task into a skill. Never fails the delivery it follows. */
export async function offerSkill(offer: Offer, { status, evidence: run }: {
  readonly status: string; readonly evidence: { readonly runId: string; readonly lastEventSequence: number };
}) {
  const { chat, chatId, api } = offer, now = offer.now?.() ?? Date.now();
  if (!worthChecking(offer, status, run.lastEventSequence, now)) return;
  try {
    if (await finishedTools(offer, run.runId, run.lastEventSequence) < SKILL_OFFER_MIN_TOOLS) return;
    chat.skillOffer = { at: now, runId: run.runId, conversationId: chat.conversationId! };
    await offer.persist();
    await api.send(chatId, "Tugas tadi cukup panjang. Simpan cara kerjanya jadi skill supaya lain kali lebih cepat?",
      [[{ text: "💾 Jadikan skill", callback_data: `${PREFIX}${run.runId}` }]]);
  } catch {
    // Best effort: the answer is already delivered.
  }
}

export const isSkillCallback = (data: string | undefined) => Boolean(data?.startsWith(PREFIX));

/** Returns the prompt to run when the tap is still valid; a second tap or a tap after /new does nothing. */
export async function acceptSkillOffer(api: TelegramPort, query: TelegramCallback, chat: ChatState, busy: boolean, persist: () => Promise<void>) {
  const offer = chat.skillOffer, runId = query.data!.slice(PREFIX.length);
  if (!offer?.runId || offer.runId !== runId || offer.conversationId !== chat.conversationId) {
    await api.answer(query.id, "Tawaran ini sudah tidak berlaku.");
    return undefined;
  }
  if (busy) {
    await api.answer(query.id, "Viper sedang bekerja. Ketuk lagi setelah selesai.");
    return undefined;
  }
  chat.skillOffer = { at: offer.at };
  await persist();
  await api.answer(query.id, "Menyiapkan skill…");
  return SKILL_OFFER_PROMPT;
}

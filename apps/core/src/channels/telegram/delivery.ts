import { offerSkill } from "./skill-offer.js";
import { offerMemories } from "./memory-offer.js";
import { CONTINUE_TEXT, continueDecision } from "../continue.js";
import { TelegramActivity, type ActivityOptions } from "./activity.js";
import type { TelegramApprovals } from "./approvals.js";
import type { TelegramPort } from "./api.js";
import { TelegramApiError } from "./api.js";
import { richChunks } from "./markdown.js";
import { followRun, type FollowOptions, type RunOutcome } from "./runs.js";
import type { ChatState } from "./state.js";
import type { TelegramEngineClient } from "./gateway.js";
import { sendRunDocuments } from "./documents.js";
import { TelegramDraft } from "./drafts.js";
import { InterimNotes, sendRich } from "./interim-notes.js";
import { createRunWake } from "./run-wake.js";
import type { TelegramQuestions } from "./questions.js";
import { extractLeakedAsk, leakedAskCard } from "./leaked-ask.js";
import { partialKind } from "../../usage/partial-outcome.js";

type Final = Extract<RunOutcome, { kind: "final" }>;
interface Delivery {
  readonly api: TelegramPort;
  readonly client: TelegramEngineClient;
  readonly approvals: TelegramApprovals;
  readonly questions: TelegramQuestions;
  readonly chat: ChatState;
  readonly chatId: number;
  /** True inside an activated group chat: memory saved here is the group's own. */
  readonly group?: boolean | undefined;
  readonly runId: string;
  readonly signal: AbortSignal;
  readonly follow?: FollowOptions | undefined;
  readonly activity?: ActivityOptions | undefined;
  readonly showActivity: boolean;
  readonly webUrl?: string | undefined;
  readonly memoryCards?: boolean | undefined;
  readonly maxAutoContinue: number;
  readonly persist: () => Promise<void>;
  readonly notify: (text: string) => Promise<void>;
  readonly forgetNotice: () => void;
  readonly markDelivered?: () => void;
  readonly startNext: (text: string, key: string, count: number) => Promise<void>;
}

/** The typing loop stops before delivering an answer, approval, clarification or failure. */
export async function deliverRun(ctx: Delivery): Promise<void> {
  const { api, client, approvals, chat, chatId, runId, signal } = ctx;
  const activity = new TelegramActivity(api, chatId, chat, ctx.persist, ctx.activity);
  const wake = createRunWake(signal);
  const notes = new InterimNotes({ api, chat, chatId, current: () => current(ctx), persist: ctx.persist });
  const draft = new TelegramDraft(api, chatId, runId, signal, client.liveText?.bind(client), wake.notify, event => {
    activity.observe(event);
    notes.observe(event);
  });
  if (ctx.showActivity) activity.start();
  let outcome: RunOutcome | undefined;
  try {
    outcome = await followDelivery(ctx, activity, wake);
  } finally {
    await Promise.allSettled([draft.stop(), activity.stop(activityStatus(outcome))]);
    await notes.settle();
  }
  if (!current(ctx)) return;
  if (outcome.kind !== "input") await ctx.questions.close(chatId, chat);
  if (!current(ctx)) return;
  if (outcome.kind === "approval") return approvals.publish(chatId, chat, runId, outcome.approvals, signal);
  await approvals.closeCards(chatId, chat);
  if (!current(ctx)) return;
  if (outcome.kind === "input") return ctx.questions.publish(chatId, chat, runId, outcome, signal);
  if (outcome.kind === "timeout") return ctx.notify("⏳ Viper masih bekerja. Hasil akan dikirim di sini saat siap.");
  return finish(ctx, outcome, notes);
}

function followDelivery(ctx: Delivery, activity: TelegramActivity, wake: ReturnType<typeof createRunWake>) {
  const { client, runId, chat, chatId, signal } = ctx;
  const attempted = new Set<string>();
  return followRun(client, runId, { ...ctx.follow, sleep: ctx.follow?.sleep ?? wake.sleep }, {
    signal, active: () => activity.start(),
    observe: snapshot => { wake.observe(snapshot.lastEventSequence); return retireCards(ctx, snapshot); },
    approve: pending => ctx.approvals.auto(chatId, chat, runId, pending, attempted, signal),
  });
}

function current({ signal, chat, runId }: Delivery) { return !signal.aborted && chat.activeRunId === runId; }

async function retireCards(ctx: Delivery, snapshot: Awaited<ReturnType<TelegramEngineClient["run"]>>) {
  if (!current(ctx)) return;
  const { chat, chatId } = ctx;
  if (chat.waitingRunId && snapshot.status !== "waiting_for_input") await ctx.questions.close(chatId, chat);
  if (!current(ctx) || !chat.approvalCards || snapshot.status === "waiting_for_approval") return;
  await ctx.approvals.closeCards(chatId, chat);
}

async function continueAutomatically(ctx: Delivery, outcome: Final, attempt: number) {
  await sendRunDocuments(ctx, outcome.evidence);
  await offerMemories(ctx, outcome.evidence);
  if (!current(ctx)) return;
  await ctx.notify(`⏳ Batas pengerjaan tercapai. Lanjut otomatis (${attempt}/${ctx.maxAutoContinue})…`);
  if (current(ctx)) {
    ctx.markDelivered?.();
    await ctx.startNext(CONTINUE_TEXT, `${ctx.runId}-continue`, attempt);
  }
  ctx.forgetNotice();
}

async function finish(ctx: Delivery, outcome: Final, notes: InterimNotes) {
  const { chat, maxAutoContinue: max } = ctx;
  const used = chat.autoContinues ?? 0;
  const decision = continueDecision(outcome.confirmedLimit, used, max);
  if (decision === "continue") {
    return continueAutomatically(ctx, outcome, used + 1);
  }
  const text = decision === "exhausted" ? '⏸ Batas pengerjaan tercapai. Ketik "lanjut" untuk meneruskan.' : finalText(outcome);
  // A transient failure keeps activeRunId on purpose: the next poll resumes at the last delivered part. A permanent
  // rejection (400 "message is too long", 403 blocked, 401 revoked) would otherwise retry forever while the chat
  // answers every new message with "Viper sedang bekerja" (observed 2026-12-21: 579 retries over 4 hours).
  try { await sendFinal(ctx, text, notes); } catch (error) {
    if (transient(error)) throw error;
    throw await releaseAfterFailure(ctx, error);
  }
  if (!current(ctx)) return;
  if (outcome.status === "completed" || outcome.status === "partial") await sendRunDocuments(ctx, outcome.evidence);
  if (!current(ctx)) return;
  ctx.forgetNotice();
  ctx.markDelivered?.();
  delete chat.activeRunId;
  delete chat.waitingRunId;
  delete chat.deliveredParts;
  delete chat.deliveredNoteSequence;
  delete chat.deliveredDocuments;
  await ctx.persist();
  await offerMemories(ctx, outcome.evidence);
  await offerSkill(ctx, outcome);
}

/** Network hiccups, rate limits and 5xx are worth retrying; everything else will fail again the same way. */
function transient(error: unknown): boolean {
  if (!(error instanceof TelegramApiError)) return true;
  return error.status === 429 || error.status >= 500;
}

/**
 * The run is over even when its answer never reached the chat: clear the busy marker so the chat is usable again, then
 * return the error that surfaces to the user in the HARD_FAILURE_TEXT wording instead of the generic retry notice.
 */
async function releaseAfterFailure(ctx: Delivery, error: unknown) {
  const { chat, runId } = ctx;
  ctx.forgetNotice();
  // Only this run's markers: after /stop the chat may already belong to a newer run whose state must survive.
  if (chat.activeRunId === runId) {
    ctx.markDelivered?.();
    delete chat.activeRunId;
    delete chat.waitingRunId;
    delete chat.deliveredParts;
    delete chat.deliveredNoteSequence;
    delete chat.deliveredDocuments;
    await ctx.persist().catch(() => undefined);
  }
  return new UndeliverableAnswer(error);
}

/** Telegram refused the answer itself (too long, blocked, revoked): retrying cannot help. */
export class UndeliverableAnswer extends Error {
  constructor(readonly detail: unknown) {
    super(detail instanceof Error ? detail.message.slice(0, 200) : "unknown error");
    this.name = "UndeliverableAnswer";
  }
}

/** A run that ends right after a note (limit, failure) can repeat that note as its final text: show it once. */
function sendFinal(ctx: Delivery, text: string, notes: InterimNotes) {
  return notes.repeats(text) ? Promise.resolve() : sendAnswer(ctx, text);
}

async function sendAnswer(ctx: Delivery, text: string) {
  const { chat, api, chatId } = ctx;
  const leak = extractLeakedAsk(text);
  const parts = leak.text ? richChunks(leak.text) : [];
  for (let index = chat.deliveredParts ?? 0; index < parts.length; index += 1) {
    if (!current(ctx)) return;
    await sendRich(api, chatId, parts[index]!);
    if (!current(ctx)) return;
    chat.deliveredParts = index + 1;
    await ctx.persist();
  }
  if (leak.ask) await sendLeakedCard(ctx, leak.ask, parts.length);
}

async function sendLeakedCard(ctx: Delivery, ask: Parameters<typeof leakedAskCard>[0], partCount: number) {
  const { chat, api, chatId } = ctx;
  if (!current(ctx) || (chat.deliveredParts ?? 0) > partCount) return;
  const card = leakedAskCard(ask);
  const sent = await api.send(chatId, card.text, card.buttons);
  chat.deliveredParts = partCount + 1;
  if (card.buttons) chat.leakedAsk = { messageId: sent.message_id, options: ask.options.map(option => option.label) };
  await ctx.persist();
}

const PARTIAL_LABEL = { answered: "🟡 Dijawab · ada langkah gagal", unconfirmed: "🟠 Hasil belum pasti", limit: "⏸ Terhenti di batas" } as const;

function partialStatus({ text, failure }: Final): string {
  const kind = partialKind(failure?.reason);
  return kind === undefined || (kind === "answered" && !text) ? "🟡 Selesai sebagian" : PARTIAL_LABEL[kind];
}

function activityStatus(outcome: RunOutcome | undefined) {
  if (outcome?.kind === "approval") return "🔐 Viper menunggu persetujuan";
  if (outcome?.kind === "input") return "❓ Viper menunggu jawaban";
  if (outcome?.kind === "final") {
    if (outcome.status === "completed") return "✅ Selesai";
    if (outcome.status === "partial") return partialStatus(outcome);
    if (outcome.status === "cancelled") return "⏹ Dibatalkan";
    return "⚠️ Berhenti";
  }
  return "Status pekerjaan sudah diperbarui.";
}

function finalText({ status, text, failure }: Final): string {
  if (status === "cancelled") return "⏹ Pekerjaan dibatalkan.";
  if (text) return text;
  const why = failureDetail(failure);
  const tail = "Detail ada di UI.";
  if (status === "failed") return `⚠️ Pekerjaan gagal${why ? ": " + why : ""}. ${tail}`;
  if (status === "partial") return `⏸ Pekerjaan belum selesai${why ? ": " + why : ""}. ${tail}`;
  return "Selesai.";
}

/** Why the run stopped, in words a user can act on; unknown codes show the raw code instead of guessing. */
const FAILURE_TEXT: Readonly<Record<string, string>> = {
  // A 400 does NOT mean the content was rejected. Measured live 2026-12-17: every Anthropic request answered
  // "You have reached your specified workspace API usage limits" — an exhausted quota, with perfectly valid input.
  // The old wording ("input tidak didukung model ini") sent the diagnosis after the wrong cause for weeks.
  UNSUPPORTED: "provider menolak permintaan (bisa kuota habis, kunci tidak valid, atau ukuran/isian konteks)",
  INVALID_RESPONSE: "model mengembalikan jawaban yang tidak bisa dibaca",
  INVALID_STATE: "proses berhenti sebelum selesai (sebagian tool gagal atau hasilnya tidak pasti)",
  OUTCOME_UNKNOWN: "hasil satu langkah belum pasti, periksa dulu sebelum mengulang",
  UNKNOWN_OUTCOME: "hasil satu langkah belum pasti, periksa dulu sebelum mengulang",
  RATE_LIMITED: "kuota/limit provider tercapai",
  TIMEOUT: "provider tidak menjawab dalam batas waktu",
  TRANSPORT: "koneksi ke provider terputus",
  PERMISSION: "akses ke provider ditolak (izin atau kunci tidak valid)",
  AUTHENTICATION_REQUIRED: "login provider perlu diperbarui",
  MODEL_FAILURE: "panggilan ke model gagal",
  TOOL_FAILURES: "beberapa tool gagal dan tidak ada jawaban akhir",
  BUDGET_EXCEEDED: "batas pengerjaan tercapai",
};

function failureDetail(failure: Final["failure"]): string | undefined {
  if (!failure) return undefined;
  const code = (failure.modelFailureCode ?? failure.reason ?? "").toUpperCase();
  // A named limit (e.g. step_limit) is more specific than the BUDGET_EXCEEDED code that wraps it.
  if (failure.reason?.toUpperCase() === "BUDGET_EXCEEDED" && failure.limit) return `batas ${failure.limit} tercapai`;
  if (!code) return failure.limit ? `batas ${failure.limit} tercapai` : undefined;
  return FAILURE_TEXT[code] ?? code;
}

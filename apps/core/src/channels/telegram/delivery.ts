import { CONTINUE_TEXT, continueDecision } from "../continue.js";
import { TelegramActivity, type ActivityOptions } from "./activity.js";
import type { TelegramApprovals } from "./approvals.js";
import { TelegramApiError, type TelegramPort } from "./api.js";
import { richChunks, type RichPart } from "./markdown.js";
import { followRun, type FollowOptions, type RunOutcome } from "./runs.js";
import type { ChatState } from "./state.js";
import type { TelegramEngineClient } from "./gateway.js";
import { sendRunDocuments } from "./documents.js";
import { TelegramDraft } from "./drafts.js";
import { createRunWake } from "./run-wake.js";
import type { TelegramQuestions } from "./questions.js";

type Final = Extract<RunOutcome, { kind: "final" }>;
interface Delivery {
  readonly api: TelegramPort;
  readonly client: TelegramEngineClient;
  readonly approvals: TelegramApprovals;
  readonly questions: TelegramQuestions;
  readonly chat: ChatState;
  readonly chatId: number;
  readonly runId: string;
  readonly signal: AbortSignal;
  readonly follow?: FollowOptions | undefined;
  readonly activity?: ActivityOptions | undefined;
  readonly showActivity: boolean;
  readonly webUrl?: string | undefined;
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
  const draft = new TelegramDraft(api, chatId, runId, signal, client.liveText?.bind(client), wake.notify);
  if (ctx.showActivity) activity.start();
  let outcome: RunOutcome | undefined;
  try {
    outcome = await followDelivery(ctx, activity, wake);
  } finally {
    await Promise.allSettled([draft.stop(), activity.stop(activityStatus(outcome))]);
  }
  if (!current(ctx)) return;
  if (outcome.kind !== "input") await ctx.questions.close(chatId, chat);
  if (!current(ctx)) return;
  if (outcome.kind === "approval") return approvals.publish(chatId, chat, runId, outcome.approvals, signal);
  await approvals.closeCards(chatId, chat);
  if (!current(ctx)) return;
  if (outcome.kind === "input") return ctx.questions.publish(chatId, chat, runId, outcome, signal);
  if (outcome.kind === "timeout") return ctx.notify("⏳ Viper masih bekerja. Hasil akan dikirim di sini saat siap.");
  return finish(ctx, outcome);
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

async function finish(ctx: Delivery, outcome: Final) {
  const { chat, runId, maxAutoContinue: max } = ctx;
  const used = chat.autoContinues ?? 0;
  const decision = continueDecision(outcome.confirmedLimit, used, max);
  if (decision === "continue") {
    await sendRunDocuments(ctx, outcome.evidence);
    if (!current(ctx)) return;
    await ctx.notify(`⏳ Batas pengerjaan tercapai. Lanjut otomatis (${used + 1}/${max})…`);
    if (current(ctx)) {
      ctx.markDelivered?.();
      await ctx.startNext(CONTINUE_TEXT, `${runId}-continue`, used + 1);
    }
    ctx.forgetNotice();
    return;
  }
  const text = decision === "exhausted" ? '⏸ Batas pengerjaan tercapai. Ketik "lanjut" untuk meneruskan.' : finalText(outcome);
  await sendAnswer(ctx, text);
  if (!current(ctx)) return;
  if (outcome.status === "completed" || outcome.status === "partial") await sendRunDocuments(ctx, outcome.evidence);
  if (!current(ctx)) return;
  ctx.forgetNotice();
  ctx.markDelivered?.();
  delete chat.activeRunId;
  delete chat.waitingRunId;
  delete chat.deliveredParts;
  delete chat.deliveredDocuments;
  await ctx.persist();
}

async function sendAnswer(ctx: Delivery, text: string) {
  const { chat, api, chatId } = ctx;
  const parts = richChunks(text);
  for (let index = chat.deliveredParts ?? 0; index < parts.length; index += 1) {
    if (!current(ctx)) return;
    await sendRich(api, chatId, parts[index]!);
    if (!current(ctx)) return;
    chat.deliveredParts = index + 1;
    await ctx.persist();
  }
}

/** Sends formatted; if Telegram rejects the entities (400) the same part goes out as plain Markdown text. */
async function sendRich(api: TelegramPort, chatId: number, part: RichPart) {
  if (!part.entities.length) { await api.send(chatId, part.text); return; }
  try { await api.send(chatId, part.text, undefined, { entities: part.entities }); }
  catch (error) {
    if (!(error instanceof TelegramApiError) || error.status !== 400) throw error;
    await api.send(chatId, part.raw);
  }
}

function activityStatus(outcome: RunOutcome | undefined) {
  if (outcome?.kind === "approval") return "🔐 Viper menunggu persetujuan.";
  if (outcome?.kind === "input") return "❓ Viper menunggu jawaban.";
  return "Status pekerjaan sudah diperbarui.";
}

function finalText({ status, text }: Final): string {
  if (status === "cancelled") return "⏹ Pekerjaan dibatalkan.";
  if (text) return text;
  if (status === "failed") return "⚠️ Pekerjaan gagal. Detail ada di UI.";
  if (status === "partial") return "⏸ Pekerjaan belum selesai. Detail ada di UI.";
  return "Selesai.";
}

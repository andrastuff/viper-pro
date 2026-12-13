import { randomBytes } from "node:crypto";
import { EngineClientFailure, type EngineClientPort } from "viper-engine";
import { ASK_REPLY_HINT, pendingAskRequest, replyContent, type AskRequest } from "../ask-reply.js";
import type { InlineButton, TelegramCallback, TelegramPort } from "./api.js";
import { chunks } from "./format.js";
import type { ChatState, QuestionCard } from "./state.js";
import { telegramInput } from "./origin.js";
import type { TelegramCardCleanup } from "./card-cleanup.js";
import { telegramUpdateKey } from "./polling.js";

type Client = Pick<EngineClientPort, "run" | "conversation" | "submitInput">;
type Input = { readonly question: string; readonly revision: number };
const NO_LONGER_OPEN = "Pertanyaan ini sudah berubah atau sudah dijawab.";

export function questionCallback(data?: string) {
  const match = /^ask:([a-f0-9]{16}):([0-5]|send)$/.exec(data ?? "");
  return match && { key: match[1]!, action: match[2] === "send" ? "send" as const : Number(match[2]) };
}

function keyboard(request: AskRequest, card: Pick<QuestionCard, "key" | "selected">): InlineButton[][] {
  const buttons = request.options.map((option, index) => [{
    text: `${card.selected.includes(index) ? "✓ " : ""}${option.label}`.slice(0, 64),
    callback_data: `ask:${card.key}:${index}`,
  }]);
  if (request.multiSelect) buttons.push([{ text: "Konfirmasi pilihan", callback_data: `ask:${card.key}:send` }]);
  return buttons;
}

export function clearWaiting(chat: ChatState) {
  delete chat.waitingRunId;
  delete chat.waitingRevision;
  delete chat.questionCard;
}

export class TelegramQuestions {
  constructor(private readonly api: TelegramPort, private readonly client: Client, private readonly persist: () => Promise<void>,
    private readonly cleanup: TelegramCardCleanup,
    private readonly resume: (chatId: number, runId: string) => void) {}

  async publish(chatId: number, chat: ChatState, runId: string, { question, revision }: Input, signal: AbortSignal) {
    if (chat.waitingRunId === runId && chat.waitingRevision === revision) return;
    await this.close(chatId, chat);
    const request = chat.conversationId ? await this.read(chat.conversationId, signal).catch(() => undefined) : undefined;
    const text = questionText(question, request);
    const parts = chunks(text);
    const ref = { key: randomBytes(8).toString("hex"), selected: [] as number[] };
    const buttons = request?.options.length ? keyboard(request, ref) : undefined;
    for (const part of parts.slice(0, -1)) {
      if (signal.aborted) return;
      await this.api.send(chatId, part);
    }
    if (signal.aborted) return;
    const tail = parts.at(-1)!;
    const sent = await this.api.send(chatId, tail, buttons);
    chat.waitingRunId = runId;
    chat.waitingRevision = revision;
    if (buttons) chat.questionCard = { ...ref, messageId: sent.message_id, text: tail };
    await this.persist();
  }

  async answerText(chatId: number, chat: ChatState, text: string, updateId: number, signal: AbortSignal): Promise<boolean> {
    const runId = chat.waitingRunId;
    if (!runId) return this.acknowledgePendingText(chat, updateId);
    try {
      const snapshot = await this.client.run(runId, { signal });
      if (snapshot.status !== "waiting_for_input") {
        await this.close(chatId, chat);
        this.resume(chatId, runId);
        return this.acknowledgePendingText(chat, updateId);
      }
      if (textTargetChanged(chat, updateId, snapshot)) {
        this.resume(chatId, runId);
        await this.acknowledgePendingText(chat, updateId);
        await this.api.send(chatId, NO_LONGER_OPEN);
        return true;
      }
      await this.submitText(chatId, chat, snapshot, text, updateId, signal);
    } catch (error) {
      if (!(error instanceof EngineClientFailure) || !["INVALID_STATE", "REVISION_CONFLICT"].includes(error.code)) throw error;
      this.resume(chatId, runId);
      await this.acknowledgePendingText(chat, updateId);
      await this.api.send(chatId, NO_LONGER_OPEN);
    }
    return true;
  }

  private async submitText(chatId: number, chat: ChatState, snapshot: RunSnapshot, text: string, updateId: number, signal: AbortSignal) {
    const request = await this.read(snapshot.conversationId, signal);
    const content = replyContent(request, text);
    if (request?.allowFreeText === false && content.length === 1) {
      await this.api.send(chatId, "Pilih tombol atau balas dengan nomor pilihan yang tersedia.");
      return;
    }
    const { runId, revision } = snapshot;
    chat.pendingTextAnswer = { updateId, runId, revision };
    await this.persist();
    await this.submit(chatId, chat, runId, revision, telegramUpdateKey(chatId, updateId), content, signal, { updateId, answer: text });
  }

  private async acknowledgePendingText(chat: ChatState, updateId: number): Promise<boolean> {
    if (chat.pendingTextAnswer?.updateId !== updateId) return false;
    delete chat.pendingTextAnswer;
    chat.lastTextUpdateId = updateId;
    await this.persist();
    return true;
  }

  async respond(query: TelegramCallback, chatId: number, chat: ChatState, signal: AbortSignal) {
    const target = questionTarget(query, chat);
    if (!target) return this.api.answer(query.id, NO_LONGER_OPEN);
    const { card, runId, revision, action } = target;
    try {
      const snapshot = await this.client.run(runId, { signal });
      if (snapshot.status !== "waiting_for_input" || snapshot.revision !== revision) {
        this.resume(chatId, runId);
        return await this.api.answer(query.id, NO_LONGER_OPEN);
      }
      const request = await this.read(snapshot.conversationId, signal);
      if (!request || chat.questionCard !== card) return await this.api.answer(query.id, NO_LONGER_OPEN);
      await this.choose({ chat, runId, revision, card, query, chatId, signal, request, action });
    } catch { await this.api.answer(query.id, "Jawaban belum berhasil dikirim. Coba lagi."); }
  }

  private async choose(ctx: Choice) {
    const { action, request, card, query, chatId } = ctx;
    if (action !== "send" && !request.options[action]) return this.api.answer(query.id, "Pilihan tidak tersedia.");
    if (action !== "send" && request.multiSelect) return this.toggle(ctx, action);
    const selected = action === "send" ? card.selected : [action];
    if (!selected.length || (action === "send" && !request.multiSelect)) return this.api.answer(query.id, "Pilih setidaknya satu jawaban.");
    const content = replyContent(request, selected.map(index => index + 1).join(","));
    if (content.length === 1) return this.api.answer(query.id, "Pilihan tidak tersedia.");
    const key = `tg-ask-${card.key}-${revisionKey(ctx.revision)}`;
    const answer = selected.map(index => request.options[index]?.label ?? `${index + 1}`).join(", ");
    await this.submit(chatId, ctx.chat, ctx.runId, ctx.revision, key, content, ctx.signal, { callbackId: query.id, answer });
  }

  private async toggle({ chatId, card, query, request }: Choice, action: number) {
    const selected = card.selected.includes(action) ? card.selected.filter(value => value !== action) : [...card.selected, action].sort((a, b) => a - b);
    await this.api.edit(chatId, card.messageId, card.text, keyboard(request, { ...card, selected }));
    card.selected = selected;
    await this.persist();
    await this.api.answer(query.id, selected.length ? `${selected.length} pilihan dipilih.` : "Pilihan dikosongkan.");
  }

  private async submit(chatId: number, chat: ChatState, runId: string, expectedRevision: number, inputId: string,
    content: ReturnType<typeof replyContent>, signal: AbortSignal,
    source: { readonly callbackId?: string; readonly updateId?: number; readonly answer?: string }) {
    signal.throwIfAborted();
    const run = await this.client.submitInput(runId, { inputId, expectedRevision, input: { content: telegramInput(content) } }, { signal });
    chat.activeRunId = run.runId;
    if (source.updateId !== undefined) {
      chat.lastTextUpdateId = source.updateId;
      delete chat.pendingTextAnswer;
    }
    if (source.callbackId) await this.api.answer(source.callbackId, "Jawaban dikirim.").catch(() => undefined);
    await this.close(chatId, chat, answeredLabel(source.answer));
    this.resume(chatId, run.runId);
  }

  async close(chatId: number, chat: ChatState, label = NO_LONGER_OPEN) {
    const card = chat.questionCard;
    if (!chat.waitingRunId && !card) return;
    clearWaiting(chat);
    // Keep the question in the chat history: the buttons go, the question and the answer stay.
    const question = card ? questionOnly(card.text) : "";
    const room = 4000 - label.length - 1;
    const text = card ? `${label}\n${question.length > room ? `${question.slice(0, room - 1).replace(/[\uD800-\uDBFF]$/u, "")}…` : question}` : label;
    await this.cleanup.retire(chatId, chat, card?.messageId, text);
  }

  private async read(conversationId: string, signal: AbortSignal) {
    const read = { conversation: (id: string, options?: Parameters<Client["conversation"]>[1]) =>
      this.client.conversation(id, { ...options, signal }) };
    return pendingAskRequest(read, conversationId);
  }
}

interface Choice {
  readonly chat: ChatState; readonly chatId: number; readonly runId: string; readonly revision: number;
  readonly request: AskRequest; readonly card: QuestionCard; readonly query: TelegramCallback;
  readonly signal: AbortSignal; readonly action: number | "send";
}

type RunSnapshot = Awaited<ReturnType<Client["run"]>>;
function textTargetChanged(chat: ChatState, updateId: number, snapshot: RunSnapshot): boolean {
  const previous = chat.pendingTextAnswer;
  if (previous?.updateId === updateId) return previous.runId !== snapshot.runId || previous.revision !== snapshot.revision;
  return chat.waitingRevision !== undefined && chat.waitingRevision !== snapshot.revision;
}

function questionText(question: string, request?: AskRequest): string {
  let hint = "Balas dengan jawaban Anda.";
  if (request?.options.length) hint = request.allowFreeText ? ASK_REPLY_HINT : "Gunakan tombol atau balas dengan nomor pilihan.";
  return `❓ ${question}\n\n${hint}`;
}

const revisionKey = (revision: number) => revision.toString(36);

function answeredLabel(answer: string | undefined): string {
  const shown = (answer ?? "").replace(/\s+/g, " ").trim();
  if (!shown) return "✅ Jawaban dikirim ke Viper.";
  return `✅ Dijawab: ${shown.length > 200 ? `${shown.slice(0, 199).replace(/[\uD800-\uDBFF]$/u, "")}…` : shown}`;
}

/** The card text minus its reply hint (always the last paragraph, see questionText). */
function questionOnly(text: string): string {
  const cut = text.lastIndexOf("\n\n");
  return cut > 0 ? text.slice(0, cut) : text;
}
function questionTarget(query: TelegramCallback, chat: ChatState) {
  const { questionCard: card, waitingRunId: runId, waitingRevision: revision } = chat;
  const callback = questionCallback(query.data);
  if (!card || !runId || revision === undefined || !callback) return undefined;
  return callback.key === card.key && query.message?.message_id === card.messageId
    ? { card, runId, revision, action: callback.action }
    : undefined;
}

import { randomBytes } from "node:crypto";
import type { EngineClientPort } from "viper-engine";
import { ASK_REPLY_HINT, pendingAskRequest, replyContent, type AskRequest } from "../ask-reply.js";
import type { InlineButton, TelegramCallback, TelegramPort } from "./api.js";
import { chunks } from "./format.js";
import type { ChatState, QuestionCard } from "./state.js";
import { telegramInput } from "./origin.js";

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
    private readonly resume: (chatId: number, runId: string) => void) {}

  async publish(chatId: number, chat: ChatState, runId: string, { question, revision }: Input, signal: AbortSignal) {
    if (chat.waitingRunId === runId && chat.waitingRevision === revision) return;
    await this.close(chatId, chat);
    const request = chat.conversationId ? await this.read(chat.conversationId, signal) : undefined;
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

  async answerText(chatId: number, chat: ChatState, text: string, key: string, signal: AbortSignal): Promise<boolean> {
    const runId = chat.waitingRunId;
    if (!runId) return false;
    try {
      const snapshot = await this.client.run(runId, { signal });
      if (snapshot.status !== "waiting_for_input") {
        await this.close(chatId, chat);
        this.resume(chatId, runId);
        return false;
      }
      if (chat.waitingRevision !== undefined && chat.waitingRevision !== snapshot.revision) {
        this.resume(chatId, runId);
        await this.api.send(chatId, NO_LONGER_OPEN);
        return true;
      }
      const request = await this.read(snapshot.conversationId, signal);
      const content = replyContent(request, text);
      if (request?.allowFreeText === false && content.length === 1) {
        await this.api.send(chatId, "Pilih tombol atau balas dengan nomor pilihan yang tersedia.");
        return true;
      }
      await this.submit(chatId, chat, runId, snapshot.revision, key, content, signal);
    } catch { await this.api.send(chatId, "Jawaban belum berhasil dikirim. Coba lagi."); }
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
    await this.submit(chatId, ctx.chat, ctx.runId, ctx.revision, key, content, ctx.signal, query.id);
  }

  private async toggle({ chatId, card, query, request }: Choice, action: number) {
    const selected = card.selected.includes(action) ? card.selected.filter(value => value !== action) : [...card.selected, action].sort((a, b) => a - b);
    await this.api.edit(chatId, card.messageId, card.text, keyboard(request, { ...card, selected }));
    card.selected = selected;
    await this.persist();
    await this.api.answer(query.id, selected.length ? `${selected.length} pilihan dipilih.` : "Pilihan dikosongkan.");
  }

  private async submit(chatId: number, chat: ChatState, runId: string, expectedRevision: number, inputId: string,
    content: ReturnType<typeof replyContent>, signal: AbortSignal, callbackId?: string) {
    signal.throwIfAborted();
    const run = await this.client.submitInput(runId, { inputId, expectedRevision, input: { content: telegramInput(content) } }, { signal });
    chat.activeRunId = run.runId;
    if (callbackId) await this.api.answer(callbackId, "Jawaban dikirim.").catch(() => undefined);
    await this.close(chatId, chat, "✅ Jawaban dikirim ke Viper.");
    this.resume(chatId, run.runId);
  }

  async close(chatId: number, chat: ChatState, label = NO_LONGER_OPEN) {
    const card = chat.questionCard;
    if (!chat.waitingRunId && !card) return;
    clearWaiting(chat);
    await this.persist();
    if (card) await this.api.edit(chatId, card.messageId, label).catch(() => undefined);
  }

  private async read(conversationId: string, signal: AbortSignal) {
    const read = { conversation: (id: string, options?: Parameters<Client["conversation"]>[1]) =>
      this.client.conversation(id, { ...options, signal }) };
    try { return await pendingAskRequest(read, conversationId); }
    catch { return undefined; }
  }
}

interface Choice {
  readonly chat: ChatState; readonly chatId: number; readonly runId: string; readonly revision: number;
  readonly request: AskRequest; readonly card: QuestionCard; readonly query: TelegramCallback;
  readonly signal: AbortSignal; readonly action: number | "send";
}

function questionText(question: string, request?: AskRequest): string {
  let hint = "Balas dengan jawaban Anda.";
  if (request?.options.length) hint = request.allowFreeText ? ASK_REPLY_HINT : "Gunakan tombol atau balas dengan nomor pilihan.";
  return `❓ ${question}\n\n${hint}`;
}

const revisionKey = (revision: number) => revision.toString(36);
function questionTarget(query: TelegramCallback, chat: ChatState) {
  const { questionCard: card, waitingRunId: runId, waitingRevision: revision } = chat;
  const callback = questionCallback(query.data);
  if (!card || !runId || revision === undefined || !callback) return undefined;
  return callback.key === card.key && query.message?.message_id === card.messageId
    ? { card, runId, revision, action: callback.action }
    : undefined;
}

import type { ApprovalView, EngineClientPort } from "viper-engine";
import type { ApprovalMode } from "../../auth/approval-mode.js";
import { TelegramApiError, type TelegramCallback, type TelegramPort } from "./api.js";
import { approvalButtons, approvalSummary, approvalText, parseCallback, type AlwaysOffer } from "./format.js";
import type { ChatState } from "./state.js";
import type { TelegramCardCleanup } from "./card-cleanup.js";
import { riskyApproval } from "../../runtime/risky-approval.js";

const CLOSED = "Persetujuan ini sudah tidak menunggu keputusan.";
const TRY_AGAIN = "Keputusan belum bisa dikirim. Coba lagi.";
type Decision = "accept" | "reject";
type Client = Pick<EngineClientPort, "run" | "decideApproval">;
type Card = NonNullable<ChatState["approvalCards"]>[string];
type Response = { readonly text: string; readonly runId?: string; readonly closeIds?: readonly string[] };

function eligible(approval: ApprovalView, runId: string) {
  return approval.status === "pending" && approval.proposal.runId === runId && approval.expiresAt > Date.now();
}

function cardFor(chat: ChatState, id: string): Card | undefined {
  const cards = chat.approvalCards;
  return cards && Object.hasOwn(cards, id) ? cards[id] : undefined;
}

export class TelegramApprovals {
  private readonly deciding = new Set<string>();

  constructor(private readonly api: TelegramPort, private readonly client: Client, private readonly persist: () => Promise<void>,
    private readonly cleanup: TelegramCardCleanup,
    private readonly readMode?: (signal?: AbortSignal) => Promise<ApprovalMode>,
    private readonly writeMode?: (mode: ApprovalMode) => Promise<void>,
  /** Optional per-chat veto of automatic approval (default: every chat follows the account mode). */
    private readonly allowAuto: (chatId: number) => boolean = () => true) {}

  /** Web and Telegram submit the same exact approval revision and proposal to Engine. */
  private async decide(approval: ApprovalView, decision: Decision, signal: AbortSignal) {
    const id = approval.approvalId;
    if (this.deciding.has(id) || signal.aborted || !eligible(approval, approval.proposal.runId)) return false;
    this.deciding.add(id);
    try {
      await this.client.decideApproval(id, { expectedRevision: approval.revision, proposal: approval.proposal, decision },
        { signal: AbortSignal.any([signal, AbortSignal.timeout(5_000)]) });
      return true;
    } finally { this.deciding.delete(id); }
  }

  async auto(chatId: number, chat: ChatState, runId: string, approvals: readonly ApprovalView[],
    attempted: Set<string>, signal: AbortSignal) {
    let progressed = false;
    if (!this.allowAuto(chatId)) return progressed;
    for (const approval of approvals) {
      const id = approval.approvalId;
      const key = `${id}:${approval.revision}`;
      if (attempted.has(key) || !eligible(approval, runId)) continue;
      const mode = await this.currentMode(signal);
      if (mode === "ask") return progressed;
      // Not marked as attempted: switching to "always allow" later must still pick this one up.
      if (mode === "ask_risky" && riskyApproval(approval)) continue;
      attempted.add(key);
      const decided = await this.decide(approval, "accept", signal).catch(() => false);
      if (!decided) return progressed;
      progressed = true;
      await this.closeCard(chatId, chat, id, "✅ Disetujui otomatis melalui pengaturan akun.");
    }
    return progressed;
  }

  private async currentMode(signal: AbortSignal): Promise<ApprovalMode> {
    if (!this.readMode || signal.aborted) return "ask";
    const mode = await this.readMode(signal).catch(() => "ask" as const);
    return signal.aborted ? "ask" : mode;
  }

  async publish(chatId: number, chat: ChatState, runId: string, approvals: readonly ApprovalView[], signal: AbortSignal) {
    const open = new Map(approvals.filter(approval => eligible(approval, runId)).map(approval => [approval.approvalId, approval]));
    await this.closeCards(chatId, chat, CLOSED, (id, card) => open.get(id)?.revision !== card.revision);
    for (const [id, approval] of open) {
      if (signal.aborted) return;
      await this.publishCard(chatId, chat, id, approval, open.size);
    }
  }

  private async publishCard(chatId: number, chat: ChatState, id: string, approval: ApprovalView, group: number) {
    const offer = await this.alwaysOffer(chatId);
    const old = cardFor(chat, id);
    if (old?.revision === approval.revision && old.alwaysOffer === offer && (old.group ?? 1) === group) return;
    const text = approvalText(approval), buttons = approvalButtons(id, offer, group);
    const edited = old && await this.api.edit(chatId, old.messageId, text, buttons)
      .then(() => old.messageId, error => priorMessageId(error, old.messageId));
    const messageId = edited ?? (await this.api.send(chatId, text, buttons)).message_id;
    chat.approvalCards = { ...chat.approvalCards, [id]: { messageId, revision: approval.revision,
      ...(offer ? { alwaysOffer: offer } : {}), ...(group > 1 ? { group } : {}), summary: approvalSummary(approval) } };
    await this.persist();
  }

  async respond(query: TelegramCallback, chatId: number, chat: ChatState, signal: AbortSignal) {
    const runId = chat.activeRunId, parsed = parseCallback(query.data);
    const card = parsed ? cardFor(chat, parsed.approvalId) : undefined;
    if (!runId || !parsed || !card || query.message?.message_id !== card.messageId) {
      await this.api.answer(query.id, "Persetujuan ini tidak dikenal atau sudah kedaluwarsa.");
      return undefined;
    }
    const result = await this.respondToCard(chat, runId, card, parsed, signal);
    await this.api.answer(query.id, result.text).catch(() => undefined);
    if (result.runId) {
      for (const id of result.closeIds ?? [parsed.approvalId]) await this.closeCard(chatId, chat, id, result.text);
    }
    return result.runId;
  }

  private async respondToCard(chat: ChatState, runId: string, card: Card,
    parsed: NonNullable<ReturnType<typeof parseCallback>>, signal: AbortSignal): Promise<Response> {
    const { approvalId, decision } = parsed;
    try {
      const snapshot = await this.client.run(runId, { signal });
      const approval = currentApproval(snapshot, runId, approvalId, card.revision);
      if (!approval) return { text: CLOSED, runId };
      if (chat.activeRunId !== runId || signal.aborted) return { text: TRY_AGAIN };
      if (decision === "always") return await this.enableAlways(card, runId);
      if (decision === "all") return await this.acceptAll(chat, snapshot, runId, signal);
      if (!await this.decide(approval, decision, signal)) return { text: TRY_AGAIN };
      const text = decision === "accept" ? "✅ Disetujui" : "❌ Ditolak";
      return { text, runId };
    } catch { return { text: TRY_AGAIN }; }
  }

  /** "Setujui semua": accepts every open approval of this run that has a card here, each at its exact revision. */
  private async acceptAll(chat: ChatState, snapshot: Awaited<ReturnType<Client["run"]>>, runId: string, signal: AbortSignal): Promise<Response> {
    const decided: string[] = [];
    for (const approval of snapshot.pendingApprovals ?? []) {
      const card = cardFor(chat, approval.approvalId);
      if (!card || card.revision !== approval.revision || !eligible(approval, runId) || signal.aborted) continue;
      if (await this.decide(approval, "accept", signal).catch(() => false)) decided.push(approval.approvalId);
    }
    if (!decided.length) return { text: TRY_AGAIN };
    return { text: `✅ Disetujui (semua: ${decided.length})`, runId, closeIds: decided };
  }

  /** In a group only the owner may tap it (TelegramGroups.callbackRefusal). */
  private async alwaysOffer(chatId: number): Promise<AlwaysOffer | undefined> {
    if (!this.writeMode || await this.readMode?.().catch(() => undefined) === "ask_risky") return undefined;
    return this.allowAuto(chatId) ? "account" : "group";
  }

  private async enableAlways(card: Card, runId: string): Promise<Response> {
    if (!card.alwaysOffer || !this.writeMode) return { text: "Ubah mode persetujuan di Pengaturan Web." };
    await this.writeMode("always_allow");
    return { text: card.alwaysOffer === "group" ? "Selalu izinkan aktif untuk DM dan Web. Persetujuan di grup ini tetap manual."
      : "Selalu izinkan aktif untuk Web, DM, dan grup.", runId };
  }

  async closeCards(chatId: number, chat: ChatState, label = CLOSED, shouldClose: (id: string, card: Card) => boolean = () => true) {
    for (const [id, card] of Object.entries(chat.approvalCards ?? {})) {
      if (shouldClose(id, card)) await this.closeCard(chatId, chat, id, label);
    }
  }

  private async closeCard(chatId: number, chat: ChatState, id: string, label: string) {
    if (!chat.approvalCards || !Object.hasOwn(chat.approvalCards, id)) return;
    const card = chat.approvalCards[id]!;
    delete chat.approvalCards[id];
    // Keep what was decided visible: the buttons go, the tool and its arguments stay in the chat history.
    const text = card.summary ? `${label}\n${card.summary}` : label;
    await this.cleanup.retire(chatId, chat, card.messageId, text);
  }
}

function currentApproval(snapshot: Awaited<ReturnType<Client["run"]>>, runId: string, id: string, revision: number) {
  if (snapshot.status !== "waiting_for_approval" || snapshot.cancelRequestedAt !== undefined) return undefined;
  const approval = snapshot.pendingApprovals?.find(item => item.approvalId === id);
  return approval?.revision === revision && eligible(approval, runId) ? approval : undefined;
}

function priorMessageId(error: unknown, messageId: number): number | undefined {
  if (!(error instanceof TelegramApiError) || error.status !== 400) throw error;
  if (/not modified/i.test(error.message)) return messageId;
  if (/not found|can't be edited/i.test(error.message)) return undefined;
  throw error;
}

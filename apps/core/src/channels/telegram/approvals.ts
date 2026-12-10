import type { ApprovalView, EngineClientPort } from "viper-engine";
import type { ApprovalMode } from "../../auth/approval-mode.js";
import type { TelegramCallback, TelegramPort } from "./api.js";
import { approvalButtons, approvalText, parseCallback } from "./format.js";
import type { ChatState } from "./state.js";

const CLOSED = "Persetujuan ini sudah tidak menunggu keputusan.";
const TRY_AGAIN = "Keputusan belum bisa dikirim. Coba lagi.";
type Decision = "accept" | "reject";
type Client = Pick<EngineClientPort, "run" | "decideApproval">;
type Card = NonNullable<ChatState["approvalCards"]>[string];
type Response = { readonly text: string; readonly runId?: string };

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
    private readonly readMode?: (signal?: AbortSignal) => Promise<ApprovalMode>) {}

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
    for (const approval of approvals) {
      const id = approval.approvalId;
      const key = `${id}:${approval.revision}`;
      if (attempted.has(key) || !eligible(approval, runId)) continue;
      if (!await this.autoEnabled(signal)) return progressed;
      attempted.add(key);
      const decided = await this.decide(approval, "accept", signal).catch(() => false);
      if (!decided) return progressed;
      progressed = true;
      await this.closeCard(chatId, chat, id, "✅ Disetujui otomatis melalui pengaturan akun.");
    }
    return progressed;
  }

  private async autoEnabled(signal: AbortSignal) {
    if (!this.readMode || signal.aborted) return false;
    const mode = await this.readMode(signal).catch(() => "ask");
    return mode === "always_allow" && !signal.aborted;
  }

  async publish(chatId: number, chat: ChatState, runId: string, approvals: readonly ApprovalView[], signal: AbortSignal) {
    const open = new Map(approvals.filter(approval => eligible(approval, runId)).map(approval => [approval.approvalId, approval]));
    await this.closeCards(chatId, chat, CLOSED, (id, card) => open.get(id)?.revision !== card.revision);
    for (const [id, approval] of open) {
      if (signal.aborted) return;
      if (cardFor(chat, id)?.revision === approval.revision) continue;
      const { message_id: messageId } = await this.api.send(chatId, approvalText(approval), approvalButtons(id));
      chat.approvalCards = { ...chat.approvalCards, [id]: { messageId, revision: approval.revision } };
      await this.persist();
    }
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
    if (result.runId) await this.closeCard(chatId, chat, parsed.approvalId, result.text);
    return result.runId;
  }

  private async respondToCard(chat: ChatState, runId: string, card: Card,
    parsed: NonNullable<ReturnType<typeof parseCallback>>, signal: AbortSignal): Promise<Response> {
    const { approvalId, decision } = parsed;
    try {
      const snapshot = await this.client.run(runId, { signal });
      const approval = snapshot.pendingApprovals?.find(item => item.approvalId === approvalId);
      if (!approval || approval.revision !== card.revision || !eligible(approval, runId)) {
        return { text: CLOSED, runId };
      }
      if (chat.activeRunId !== runId || !await this.decide(approval, decision, signal)) return { text: TRY_AGAIN };
      const text = decision === "accept" ? "✅ Disetujui" : "❌ Ditolak";
      return { text, runId };
    } catch { return { text: TRY_AGAIN }; }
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
    await this.persist().catch(() => undefined);
    await this.api.edit(chatId, card.messageId, label).catch(() => undefined);
  }
}

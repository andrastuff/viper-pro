import crypto from "node:crypto";
import type { ChannelId } from "./adapter.js";

export interface ChannelAllowRule {
  readonly channel: ChannelId;
  readonly senderIds: readonly string[];
  readonly groupIds: readonly string[];
  readonly dmPolicy: "allowlist" | "pairing" | "open";
}

export interface PairingTicket {
  readonly code: string;
  readonly channel: ChannelId;
  readonly senderId: string;
  readonly createdAt: number;
  readonly expiresAt: number;
}

const DEFAULT_PAIRING_TTL_MS = 10 * 60_000;

/**
 * Unified DM pairing and allowlist policy across messaging adapters (Telegram, WhatsApp, Slack, Discord).
 */
export class ChannelPolicy {
  private readonly rules = new Map<ChannelId, ChannelAllowRule>();
  private readonly tickets = new Map<string, PairingTicket>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  setRule(rule: ChannelAllowRule): void {
    this.rules.set(rule.channel, rule);
  }

  getRule(channel: ChannelId): ChannelAllowRule | undefined {
    return this.rules.get(channel);
  }

  isAllowed(input: { readonly channel: ChannelId; readonly senderId: string; readonly chatId: string; readonly isGroup: boolean }): boolean {
    const rule = this.rules.get(input.channel);
    if (!rule) return false;
    if (input.isGroup) {
      return rule.groupIds.includes(input.chatId);
    }
    if (rule.dmPolicy === "open") return true;
    return rule.senderIds.includes(input.senderId);
  }

  issuePairingCode(channel: ChannelId, senderId: string, ttlMs = DEFAULT_PAIRING_TTL_MS): PairingTicket {
    const code = crypto.randomBytes(3).toString("hex").toUpperCase();
    const createdAt = this.now();
    const ticket: PairingTicket = { code, channel, senderId, createdAt, expiresAt: createdAt + ttlMs };
    this.tickets.set(code, ticket);
    return ticket;
  }

  approvePairingCode(code: string): ChannelAllowRule | null {
    const normalized = code.trim().toUpperCase();
    const ticket = this.tickets.get(normalized);
    if (!ticket) return null;
    this.tickets.delete(normalized);
    if (ticket.expiresAt <= this.now()) return null;

    const current = this.rules.get(ticket.channel) ?? {
      channel: ticket.channel,
      senderIds: [],
      groupIds: [],
      dmPolicy: "pairing" as const,
    };
    const nextSenders = current.senderIds.includes(ticket.senderId)
      ? current.senderIds
      : [...current.senderIds, ticket.senderId];
    const updated: ChannelAllowRule = { ...current, senderIds: nextSenders };
    this.rules.set(ticket.channel, updated);
    return updated;
  }
}

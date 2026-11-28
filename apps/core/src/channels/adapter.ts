export type ChannelId = "telegram" | "whatsapp" | "slack" | "discord" | "email";

export interface ChannelHealth {
  readonly id: ChannelId;
  readonly connected: boolean;
  readonly state: "running" | "offline" | "attention" | "disabled";
  readonly detail?: string;
}

export interface ChannelTarget {
  readonly chatId: string;
  readonly threadId?: string;
}

export interface InboundMessage {
  readonly channel: ChannelId;
  readonly chatId: string;
  readonly senderId: string;
  readonly senderName?: string;
  readonly text: string;
  readonly isGroup: boolean;
  readonly timestamp: number;
}

export interface OutboundMessage {
  readonly text: string;
  readonly mediaPath?: string;
  readonly caption?: string;
}

export interface ChannelAdapter {
  readonly id: ChannelId;
  status(): Promise<ChannelHealth>;
  start(): Promise<void>;
  stop(): Promise<void>;
  sendMessage(target: ChannelTarget, payload: OutboundMessage): Promise<{ readonly ok: boolean; readonly id?: string; readonly error?: string }>;
  onInbound?(handler: (msg: InboundMessage) => Promise<void>): void;
}

/** Unified registry for messaging channel adapters (Telegram, WhatsApp, Email, Slack, Discord). */
export class ChannelRegistry {
  private readonly adapters = new Map<ChannelId, ChannelAdapter>();

  register(adapter: ChannelAdapter): void {
    this.adapters.set(adapter.id, adapter);
  }

  get(id: ChannelId): ChannelAdapter | undefined {
    return this.adapters.get(id);
  }

  list(): readonly ChannelAdapter[] {
    return [...this.adapters.values()];
  }

  async healthAll(): Promise<readonly ChannelHealth[]> {
    return Promise.all(this.list().map((adapter) => adapter.status()));
  }
}

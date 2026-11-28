import type { ChannelAdapter, ChannelHealth, ChannelId, ChannelTarget, OutboundMessage } from "./adapter.js";
import type { TelegramConnections } from "./telegram/connections.js";
import type { BotSupervisor } from "./telegram/supervisor.js";

export interface TelegramAdapterOptions {
  readonly connections: TelegramConnections;
  readonly supervisor: BotSupervisor;
}

/**
 * ChannelAdapter shim that wraps the existing TelegramConnections / BotSupervisor.
 * Health reflects whether ≥1 bot connection is configured and the supervisor has an
 * active runner. Outbound sends are not supported through this shim — Telegram bots
 * push messages reactively; for proactive sends use the Telegram MCP tools instead.
 */
export class TelegramChannelAdapter implements ChannelAdapter {
  readonly id: ChannelId = "telegram";

  constructor(private readonly opts: TelegramAdapterOptions) {}

  async status(): Promise<ChannelHealth> {
    try {
      const accounts = await this.opts.connections.accounts();
      if (accounts.length === 0) {
        return { id: "telegram", connected: false, state: "offline", detail: "No bots configured" };
      }
      // Check runner state for the first account as a health proxy.
      const firstStatus = this.opts.supervisor.status(accounts[0]!);
      const running = firstStatus.state === "running";
      return running
        ? { id: "telegram", connected: true, state: "running" }
        : { id: "telegram", connected: false, state: "attention", detail: `Bot state: ${firstStatus.state}` };
    } catch (err) {
      return { id: "telegram", connected: false, state: "offline", detail: err instanceof Error ? err.message : "unknown" };
    }
  }

  async start(): Promise<void> {
    await this.opts.supervisor.startAll();
  }

  async stop(): Promise<void> {
    await this.opts.supervisor.stopAll();
  }

  /**
   * Telegram bots are reactive (users initiate). Proactive sends are out-of-scope here;
   * use the Telegram MCP tool `telegram_send` for operator-initiated messages.
   */
  async sendMessage(
    _target: ChannelTarget,
    _payload: OutboundMessage,
  ): Promise<{ readonly ok: boolean; readonly error?: string }> {
    return { ok: false, error: "Use the telegram_send MCP tool for proactive Telegram messages" };
  }
}

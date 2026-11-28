import type { ChannelAdapter, ChannelHealth, ChannelId, ChannelTarget, OutboundMessage } from "./adapter.js";
import type { EmailStore } from "./email/store.js";

export interface EmailAdapterOptions {
  readonly emails: EmailStore;
  /**
   * Account key to use for health checks and outbound sends.
   * Defaults to `"default"` (the conventional single-account key Viper uses).
   */
  readonly accountKey?: string;
}

const DEFAULT_ACCOUNT = "default";

/**
 * ChannelAdapter shim wrapping EmailStore.
 * Health reflects whether the default SMTP account is configured.
 * Outbound sends delegate to EmailStore.send().
 */
export class EmailChannelAdapter implements ChannelAdapter {
  readonly id: ChannelId = "email";
  private readonly accountKey: string;

  constructor(private readonly opts: EmailAdapterOptions) {
    this.accountKey = opts.accountKey ?? DEFAULT_ACCOUNT;
  }

  async status(): Promise<ChannelHealth> {
    try {
      const view = await this.opts.emails.status(this.accountKey);
      if (view.connected) {
        return { id: "email", connected: true, state: "running", ...(view.from ? { detail: view.from } : {}) };
      }
      return { id: "email", connected: false, state: "offline", detail: "No SMTP account configured" };
    } catch (err) {
      return { id: "email", connected: false, state: "offline", detail: err instanceof Error ? err.message : "unknown" };
    }
  }

  async start(): Promise<void> {
    // Email is stateless (SMTP per-send).
  }

  async stop(): Promise<void> {
    // Nothing to stop.
  }

  async sendMessage(
    target: ChannelTarget,
    payload: OutboundMessage,
  ): Promise<{ readonly ok: boolean; readonly id?: string; readonly error?: string }> {
    try {
      await this.opts.emails.send(this.accountKey, {
        to: target.chatId,
        subject: payload.caption ?? "Viper notification",
        body: payload.text,
      });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "send failed" };
    }
  }
}

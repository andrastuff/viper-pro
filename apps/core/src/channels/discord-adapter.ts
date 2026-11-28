import type { ChannelAdapter, ChannelHealth, ChannelTarget, OutboundMessage } from "./adapter.js";

export interface DiscordAdapterOptions {
  readonly botToken?: string;
  readonly apiBase?: string;
  readonly fetcher?: typeof fetch;
}

/** ChannelAdapter implementation backed by Discord REST API v10 (`users/@me`, `channels/:id/messages`). */
export class DiscordChannelAdapter implements ChannelAdapter {
  readonly id = "discord" as const;
  private readonly botToken: string;
  private readonly apiBase: string;
  private readonly fetcher: typeof fetch;

  constructor(options: DiscordAdapterOptions = {}) {
    this.botToken = (options.botToken ?? process.env.DISCORD_BOT_TOKEN ?? "").trim();
    this.apiBase = (options.apiBase ?? "https://discord.com/api/v10").replace(/\/$/, "");
    this.fetcher = options.fetcher ?? fetch;
  }

  async status(): Promise<ChannelHealth> {
    if (!this.botToken) return { id: "discord", connected: false, state: "offline", detail: "DISCORD_BOT_TOKEN missing" };
    try {
      const res = await this.fetcher(`${this.apiBase}/users/@me`, {
        headers: { authorization: `Bot ${this.botToken}` },
        signal: AbortSignal.timeout(5000),
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string; username?: string; message?: string };
      if (!res.ok || !json.id) return { id: "discord", connected: false, state: "attention", detail: json.message ?? `HTTP ${res.status}` };
      return { id: "discord", connected: true, state: "running", ...(json.username ? { detail: json.username } : {}) };
    } catch (err) {
      return { id: "discord", connected: false, state: "offline", detail: err instanceof Error ? err.message : "unreachable" };
    }
  }

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  async sendMessage(target: ChannelTarget, payload: OutboundMessage): Promise<{ readonly ok: boolean; readonly id?: string; readonly error?: string }> {
    if (!this.botToken) return { ok: false, error: "DISCORD_BOT_TOKEN missing" };
    try {
      const res = await this.fetcher(`${this.apiBase}/channels/${encodeURIComponent(target.chatId)}/messages`, {
        method: "POST",
        headers: { authorization: `Bot ${this.botToken}`, "content-type": "application/json" },
        body: JSON.stringify({ content: payload.text.slice(0, 2000) }),
        signal: AbortSignal.timeout(10_000),
      });
      const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!res.ok || !json.id) return { ok: false, error: json.message ?? `HTTP ${res.status}` };
      return { ok: true, id: json.id };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "send failed" };
    }
  }
}

import type { ChannelAdapter, ChannelHealth, ChannelTarget, OutboundMessage } from "./adapter.js";

export interface SlackAdapterOptions {
  readonly botToken?: string;
  readonly apiBase?: string;
  readonly fetcher?: typeof fetch;
}

/** ChannelAdapter implementation backed by the Slack Web API (`auth.test`, `chat.postMessage`). */
export class SlackChannelAdapter implements ChannelAdapter {
  readonly id = "slack" as const;
  private readonly botToken: string;
  private readonly apiBase: string;
  private readonly fetcher: typeof fetch;

  constructor(options: SlackAdapterOptions = {}) {
    this.botToken = (options.botToken ?? process.env.SLACK_BOT_TOKEN ?? "").trim();
    this.apiBase = (options.apiBase ?? "https://slack.com/api").replace(/\/$/, "");
    this.fetcher = options.fetcher ?? fetch;
  }

  async status(): Promise<ChannelHealth> {
    if (!this.botToken) return { id: "slack", connected: false, state: "offline", detail: "SLACK_BOT_TOKEN missing" };
    try {
      const res = await this.fetcher(`${this.apiBase}/auth.test`, {
        method: "POST",
        headers: { authorization: `Bearer ${this.botToken}` },
        signal: AbortSignal.timeout(5000),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; team?: string; error?: string };
      if (!res.ok || !json.ok) return { id: "slack", connected: false, state: "attention", detail: json.error ?? `HTTP ${res.status}` };
      return { id: "slack", connected: true, state: "running", ...(json.team ? { detail: json.team } : {}) };
    } catch (err) {
      return { id: "slack", connected: false, state: "offline", detail: err instanceof Error ? err.message : "unreachable" };
    }
  }

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  async sendMessage(target: ChannelTarget, payload: OutboundMessage): Promise<{ readonly ok: boolean; readonly id?: string; readonly error?: string }> {
    if (!this.botToken) return { ok: false, error: "SLACK_BOT_TOKEN missing" };
    try {
      const res = await this.fetcher(`${this.apiBase}/chat.postMessage`, {
        method: "POST",
        headers: { authorization: `Bearer ${this.botToken}`, "content-type": "application/json; charset=utf-8" },
        body: JSON.stringify({
          channel: target.chatId,
          text: payload.text,
          ...(target.threadId ? { thread_ts: target.threadId } : {}),
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; ts?: string; error?: string };
      if (!res.ok || !json.ok) return { ok: false, error: json.error ?? `HTTP ${res.status}` };
      return { ok: true, ...(json.ts ? { id: json.ts } : {}) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "send failed" };
    }
  }
}

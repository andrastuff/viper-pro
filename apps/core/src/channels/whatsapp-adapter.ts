import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChannelAdapter, ChannelHealth, ChannelTarget, OutboundMessage } from "./adapter.js";

export interface WhatsAppAdapterOptions {
  readonly bridgeUrl?: string;
  readonly tokenPath?: string;
  readonly fetcher?: typeof fetch;
}

const DEFAULT_TOKEN_PATH = path.join(os.homedir(), "Library", "Application Support", "viper-whatsapp", "bridge.token");

function readToken(tokenPath: string): string | null {
  try {
    const raw = fs.readFileSync(tokenPath, "utf8").trim();
    return raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

/** ChannelAdapter implementation backed by the local viper-whatsapp bridge (:4789). */
export class WhatsAppChannelAdapter implements ChannelAdapter {
  readonly id = "whatsapp" as const;
  private readonly bridgeUrl: string;
  private readonly tokenPath: string;
  private readonly fetcher: typeof fetch;

  constructor(options: WhatsAppAdapterOptions = {}) {
    this.bridgeUrl = (options.bridgeUrl ?? `http://127.0.0.1:${process.env.WA_BRIDGE_PORT || 4789}`).replace(/\/$/, "");
    this.tokenPath = options.tokenPath ?? DEFAULT_TOKEN_PATH;
    this.fetcher = options.fetcher ?? fetch;
  }

  async status(): Promise<ChannelHealth> {
    const token = readToken(this.tokenPath);
    if (!token) return { id: "whatsapp", connected: false, state: "offline", detail: "bridge.token missing" };
    try {
      const res = await this.fetcher(`${this.bridgeUrl}/health`, {
        headers: { "x-bridge-token": token },
        signal: AbortSignal.timeout(1500),
      });
      if (!res.ok) return { id: "whatsapp", connected: false, state: "attention", detail: `HTTP ${res.status}` };
      const json = (await res.json()) as { ok?: boolean; ready?: boolean };
      if (json.ok && json.ready) return { id: "whatsapp", connected: true, state: "running" };
      return { id: "whatsapp", connected: false, state: "attention", detail: "client_not_ready" };
    } catch {
      return { id: "whatsapp", connected: false, state: "offline", detail: "bridge unreachable" };
    }
  }

  async start(): Promise<void> {
    // Lifecycle managed by viper-whatsapp daemon / UI start_bridge endpoint.
  }

  async stop(): Promise<void> {
    // Lifecycle managed externally.
  }

  async sendMessage(target: ChannelTarget, payload: OutboundMessage): Promise<{ readonly ok: boolean; readonly id?: string; readonly error?: string }> {
    const token = readToken(this.tokenPath);
    if (!token) return { ok: false, error: "bridge.token missing" };
    const endpoint = payload.mediaPath ? "/send-media" : "/send";
    try {
      const res = await this.fetcher(`${this.bridgeUrl}${endpoint}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-bridge-token": token },
        body: JSON.stringify(bridgeBody(target, payload)),
        signal: AbortSignal.timeout(10_000),
      });
      return bridgeOutcome(res.ok, res.status, (await res.json().catch(() => ({}))) as BridgeReply);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "send failed" };
    }
  }
}

interface BridgeReply { ok?: boolean; id?: string; error?: string }

function bridgeBody(target: ChannelTarget, payload: OutboundMessage) {
  if (!payload.mediaPath) return { chatId: target.chatId, text: payload.text };
  return { chatId: target.chatId, filePath: payload.mediaPath, ...(payload.caption ? { caption: payload.caption } : {}) };
}

function bridgeOutcome(httpOk: boolean, status: number, json: BridgeReply) {
  if (!httpOk || !json.ok) return { ok: false, error: json.error ?? `HTTP ${status}` };
  return { ok: true, ...(json.id ? { id: json.id } : {}) };
}

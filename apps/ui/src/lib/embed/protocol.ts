/**
 * viper-ui ⇄ host app postMessage protocol, version 1 (docs/architecture.md, "Protokol postMessage").
 * Every message is { source: "viper", version: 1, type, payload }. Receivers check the sender's
 * origin against an allowlist AND that it is the expected window; anything else is ignored.
 */
export const PROTOCOL_VERSION = 1;
/** Page context is data for the model, not authority; bounded so a host cannot flood prompts. */
export const MAX_CONTEXT_BYTES = 2048;

export type HostMessage =
  | { readonly type: "context"; readonly payload: Readonly<Record<string, unknown>> }
  | { readonly type: "visibility"; readonly payload: { readonly open: boolean } }
  | { readonly type: "page-snapshot"; readonly payload: PageSnapshotReply }
  | { readonly type: "host-info"; readonly payload: HostInfo };

/** What the host page's embed.js can do (sent on "ready"); absent = an older loader. */
export interface HostInfo {
  readonly loader: number;
  readonly pageRead: boolean;
}

/** The host's answer to "page-read": a bounded snapshot of its page, or why it could not be read. */
export interface PageSnapshotReply {
  readonly requestId: string;
  readonly snapshot?: Readonly<Record<string, unknown>>;
  readonly error?: string;
}

/** Upper bound for a page snapshot from the host (the loader itself caps it far lower). */
export const MAX_SNAPSHOT_BYTES = 40 * 1024;

export type PanelMessageType = "ready" | "unread" | "request-close" | "auth-required" | "page-read";

interface Envelope { source?: unknown; version?: unknown; type?: unknown; payload?: unknown }

/**
 * A message from the host app, or null when it must be ignored: wrong window, origin not allowed,
 * wrong envelope/version, unknown type or malformed payload.
 */
export function parseHostMessage(event: Pick<MessageEvent, "origin" | "source" | "data">, expectedSource: unknown,
  allowedOrigins: readonly string[]): HostMessage | null {
  const data = envelope(event, expectedSource, allowedOrigins);
  if (data === null) return null;
  if (data.type === "visibility") {
    const open = (data.payload as { open?: unknown } | null)?.open;
    return typeof open === "boolean" ? { type: "visibility", payload: { open } } : null;
  }
  if (data.type === "context") {
    const context = sanitizeContext(data.payload);
    return context === null ? null : { type: "context", payload: context };
  }
  if (data.type === "host-info") return parseHostInfo(data.payload);
  if (data.type === "page-snapshot") {
    const reply = parseSnapshotReply(data.payload);
    return reply === null ? null : { type: "page-snapshot", payload: reply };
  }
  return null;
}

function parseHostInfo(value: unknown): HostMessage | null {
  const info = (value ?? {}) as { loader?: unknown; pageRead?: unknown };
  return typeof info.loader === "number" && typeof info.pageRead === "boolean"
    ? { type: "host-info", payload: { loader: info.loader, pageRead: info.pageRead } } : null;
}

function parseSnapshotReply(value: unknown): PageSnapshotReply | null {
  const { requestId, snapshot, error } = (value ?? {}) as { requestId?: unknown; snapshot?: unknown; error?: unknown };
  if (typeof requestId !== "string" || requestId.length > 128) return null;
  if (typeof error === "string") return { requestId, error: error.slice(0, 64) };
  const plain = snapshot !== null && typeof snapshot === "object" && !Array.isArray(snapshot) ? snapshot : null;
  if (plain === null) return null;
  const json = JSON.stringify(plain);
  if (new TextEncoder().encode(json).byteLength > MAX_SNAPSHOT_BYTES) return { requestId, error: "too_large" };
  return { requestId, snapshot: JSON.parse(json) as Record<string, unknown> };
}

/** The protocol envelope from the expected window and an allowed origin, else null. */
function envelope(event: Pick<MessageEvent, "origin" | "source" | "data">, expectedSource: unknown,
  allowedOrigins: readonly string[]): Envelope | null {
  if (event.source !== expectedSource || !allowedOrigins.includes(event.origin)) return null;
  const data = event.data as Envelope | null;
  return data && data.source === "viper" && data.version === PROTOCOL_VERSION ? data : null;
}

/** Plain JSON object within MAX_CONTEXT_BYTES; null for anything else (arrays, functions, oversized). */
export function sanitizeContext(value: unknown): Readonly<Record<string, unknown>> | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  let json: string;
  try {
    json = JSON.stringify(value);
  } catch {
    return null;
  }
  if (new TextEncoder().encode(json).byteLength > MAX_CONTEXT_BYTES) return null;
  return Object.freeze(JSON.parse(json) as Record<string, unknown>);
}

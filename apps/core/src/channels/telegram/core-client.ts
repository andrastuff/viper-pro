import { createEngineClient } from "viper-engine";
import { EventSourceParserStream, type EventSourceMessage } from "eventsource-parser/stream";
import type { TelegramDocument } from "./api.js";
import type { TelegramEngineClient } from "./gateway.js";
import { validDownloadPath } from "./documents.js";
import type { KeySourceView, ModelCatalogView, ModelsPort } from "./models.js";
import { memoryPort } from "./memory-client.js";
import type { FollowupsPort, PendingFollowup } from "./schedules.js";
import { TELEGRAM_RUN_DISCOVERY, type DiscoveredRun } from "./run-discovery.js";
import { parseLiveEvent, type LiveRunEvent } from "./live-events.js";

export interface LiveTextChunk { readonly modelCallId: string; readonly delta: string }
const MAX_UPLOAD_BYTES = 50_000_000; // Telegram Bot API sendDocument limit.
const WAKE_EVENTS = new Set(["approval.required", "run.completed", "run.partial", "run.failed", "run.cancelled"]);

export function createTelegramClient(baseUrl: string, viperToken: string, fetcher: typeof fetch = fetch): TelegramEngineClient {
  const base = new URL(baseUrl).origin;
  const client = createEngineClient({ baseUrl, getToken: async () => viperToken, fetch: fetcher });
  const authorized = (path: string, signal: AbortSignal, accept?: string) => fetcher(new URL(path, base), {
    redirect: "error", signal, headers: { authorization: `Bearer ${viperToken}`, ...(accept ? { accept } : {}) },
  });
  return Object.assign(client, {
    liveText: (runId: string, signal: AbortSignal, onWake?: (sequence: number) => void, onEvent?: (event: LiveRunEvent) => void) =>
      liveText(authorized, runId, signal, { onWake, onEvent }),
    downloadArtifact: (path: string, signal: AbortSignal) => downloadArtifact(authorized, path, signal),
    models: modelsPort(base, viperToken, fetcher),
    followups: followupsPort(base, viperToken, fetcher),
    memory: memoryPort(base, viperToken, fetcher),
    discoverRun: async (conversationId: string, after: number | undefined, signal: AbortSignal) => {
      const query = new URLSearchParams({ conversationId, ...(after === undefined ? {} : { after: String(after) }) });
      const response = await authorized(`${TELEGRAM_RUN_DISCOVERY}?${query}`, AbortSignal.any([signal, AbortSignal.timeout(5_000)]));
      if (!response.ok) throw new Error(`Telegram run discovery HTTP ${response.status}`);
      return ((await response.json()) as { next: DiscoveredRun | null }).next;
    },
  });
}

function modelsPort(base: string, token: string, fetcher: typeof fetch): ModelsPort {
  const call = (init: RequestInit, signal: AbortSignal, suffix = "") => fetcher(new URL("/api/v1/models" + suffix, base), {
    redirect: "error", ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    headers: { authorization: `Bearer ${token}`, ...(init.body ? { "content-type": "application/json" } : {}) } });
  return {
    async catalog(signal) {
      const response = await call({}, signal);
      if (!response.ok) throw new Error(`models ${response.status}`);
      return await response.json() as ModelCatalogView;
    },
    async currentEffort(signal) {
      const response = await call({}, signal, "/current");
      if (response.status === 404) return undefined; // standalone gateway connected to an earlier Core
      if (!response.ok) throw new Error(`current model ${response.status}`);
      const { effort } = await response.json() as { effort?: unknown };
      return effort === "low" || effort === "medium" || effort === "high" ? effort : undefined;
    },
    async select(choice, signal) {
      const response = await call({ method: "POST", body: JSON.stringify(choice) }, signal);
      if (response.ok) return { ok: true };
      const body = await response.json().catch(() => undefined) as { error?: { message?: unknown } } | undefined;
      return { ok: false, message: typeof body?.error?.message === "string" ? body.error.message : "Model tidak dapat dipilih." };
    },
    async keySources(signal) {
      const response = await call({}, signal, "/key-sources");
      if (!response.ok) return undefined; // 403 for non-owners, 404 on an earlier Core: simply no source switch
      return ((await response.json()) as { sources?: Record<string, KeySourceView> }).sources;
    },
    async selectKeySource(provider, source, signal) {
      const response = await call({ method: "POST", body: JSON.stringify({ provider, source }) }, signal, "/key-source");
      if (response.ok) return { ok: true };
      const body = await response.json().catch(() => undefined) as { error?: { message?: unknown } } | undefined;
      return { ok: false, message: typeof body?.error?.message === "string" ? body.error.message : "Sumber API key tidak dapat diganti." };
    },
  };
}

function followupsPort(base: string, token: string, fetcher: typeof fetch): FollowupsPort {
  const call = (path: string, signal: AbortSignal, method = "GET") => fetcher(new URL(`/api/pro/followups${path}`, base), {
    method, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]), headers: { authorization: `Bearer ${token}` } });
  return {
    async pending(signal) {
      const response = await call("/pending", signal);
      if (!response.ok) throw new Error(`followups ${response.status}`);
      return ((await response.json()) as { followups?: PendingFollowup[] }).followups ?? [];
    },
    async cancel(id, signal) {
      const response = await call(`/${encodeURIComponent(id)}/cancel`, signal, "POST");
      const body = await response.json().catch(() => undefined) as { followup?: { status?: string }; error?: { message?: unknown } } | undefined;
      if (response.ok) return body?.followup?.status === "cancelled" ? { ok: true } : { ok: false, message: "Jadwal sudah berjalan atau selesai." };
      return { ok: false, message: typeof body?.error?.message === "string" ? body.error.message : "Jadwal tidak dapat dibatalkan." };
    },
  };
}

type AuthorizedGet = (path: string, signal: AbortSignal, accept?: string) => Promise<Response>;

interface LiveHooks {
  readonly onWake?: ((sequence: number) => void) | undefined;
  readonly onEvent?: ((event: LiveRunEvent) => void) | undefined;
}

async function* liveText(get: AuthorizedGet, runId: string, stop: AbortSignal, hooks: LiveHooks): AsyncGenerator<LiveTextChunk> {
  const lifetime = new AbortController();
  const signal = AbortSignal.any([stop, lifetime.signal]);
  const timer = setTimeout(() => lifetime.abort(), 10_000);
  try {
    const response = await get(`/api/v1/runs/${encodeURIComponent(runId)}/events`, signal, "text/event-stream");
    clearTimeout(timer);
    if (!response.ok || !/^text\/event-stream(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) return;
    if (!response.body) return;
    const frames = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(new EventSourceParserStream({ maxBufferSize: 512_000 }));
    for await (const frame of frames) {
      const chunk = parseLiveText(frame, runId);
      if (chunk) { yield chunk; continue; }
      dispatchDurable(frame, runId, hooks);
    }
  } finally { clearTimeout(timer); lifetime.abort(); }
}

/** Durable frames feed the status (tools, plan, interim text) and wake the snapshot loop. A faulty hook never ends the stream. */
function dispatchDurable(frame: EventSourceMessage, runId: string, { onWake, onEvent }: LiveHooks) {
  if (frame.id === undefined) return;
  const event = onEvent && parseLiveEvent(frame, runId);
  if (event) {
    try { onEvent?.(event); } catch { /* Display only. */ }
  }
  const sequence = onWake && parseRunWake(frame, runId);
  if (sequence !== undefined) onWake?.(sequence);
}

function parseRunWake(frame: EventSourceMessage, runId: string): number | undefined {
  if (!frame.id || !frame.event || !WAKE_EVENTS.has(frame.event)) return undefined;
  try {
    const event = JSON.parse(frame.data);
    if (event?.runId === runId && event.type === frame.event && Number.isSafeInteger(event.sequence) && event.sequence > 0) return event.sequence;
  } catch { /* A malformed hint leaves the snapshot timer in charge. */ }
  return undefined;
}

export function parseLiveText(frame: EventSourceMessage, runId: string): LiveTextChunk | undefined {
  if (frame.event !== "message.delta" || frame.id !== undefined || frame.data.length > 128_000) return undefined;
  try { return matchingDelta(JSON.parse(frame.data), runId); }
  catch { return undefined; }
}

function matchingDelta(raw: unknown, runId: string): LiveTextChunk | undefined {
  const value = raw as { runId?: unknown; modelCallId?: unknown; delta?: unknown; type?: unknown } | null;
  if (value?.runId !== runId || value.type !== "message.delta") return undefined;
  const { modelCallId, delta } = value;
  return typeof modelCallId === "string" && typeof delta === "string" && delta.length <= 16_384 ? { modelCallId, delta } : undefined;
}

async function downloadArtifact(get: AuthorizedGet, path: string, stop: AbortSignal): Promise<TelegramDocument | undefined> {
  if (!validDownloadPath(path)) return undefined;
  const signal = AbortSignal.any([stop, AbortSignal.timeout(30_000)]);
  const response = await get(path, signal);
  const disposition = response.headers.get("content-disposition") ?? "";
  if (!response.ok || !/^attachment(?:;|$)/i.test(disposition) || Number(response.headers.get("content-length")) > MAX_UPLOAD_BYTES) {
    await response.body?.cancel();
    return undefined;
  }
  const file = await boundedBlob(response);
  if (!file) return undefined;
  const name = decodeURIComponent(path.split("/").at(-1)!).replace(/[\x00-\x1f\x7f]/g, "_");
  return { file, name };
}

async function boundedBlob(response: Response): Promise<Blob | undefined> {
  const parts: BlobPart[] = [];
  let bytes = 0;
  if (response.body) {
    for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      if (bytes > MAX_UPLOAD_BYTES) return undefined;
      parts.push(chunk);
    }
  }
  return new Blob(parts, { type: response.headers.get("content-type") ?? "application/octet-stream" });
}

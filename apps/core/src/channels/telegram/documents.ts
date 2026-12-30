import type { TelegramPort } from "./api.js";
import type { TelegramEngineClient } from "./gateway.js";
import type { ChatState } from "./state.js";
import { webChatLink } from "./controls.js";
type PublicMessage = Awaited<ReturnType<TelegramEngineClient["conversation"]>>["messages"][number];

export interface ArtifactRun {
  readonly runId: string;
  readonly conversationId: string;
  readonly lastEventSequence: number;
}

const DOWNLOAD = /^\/files\/[A-Za-z0-9_.-]{1,64}\/[A-Za-z0-9_-]{27}\/[A-Za-z0-9_.!~*'()%/-]+$/;
export function validDownloadPath(value: string): boolean {
  if (!DOWNLOAD.test(value) || value.length > 4096) return false;
  try {
    const parts = value.split("/");
    if (parts[2] === "." || parts[2] === "..") return false;
    return parts.slice(4).every(part => {
      const decoded = decodeURIComponent(part);
      return decoded !== "" && decoded !== "." && decoded !== ".." && !/[\/\\\x00-\x1f\x7f]/.test(decoded);
    });
  } catch { return false; }
}

interface DocumentDelivery {
  readonly api: TelegramPort;
  readonly client: TelegramEngineClient;
  readonly chat: ChatState;
  readonly chatId: number;
  readonly signal: AbortSignal;
  readonly persist: () => Promise<void>;
  readonly webUrl?: string | undefined;
}

/** Only links published by confirmed tool results belonging to this run are eligible for Telegram delivery. */
export async function sendRunDocuments(ctx: DocumentDelivery, run: ArtifactRun) {
  if (!ctx.api.sendDocument || !ctx.client.downloadArtifact) return;
  const discovery = AbortSignal.any([ctx.signal, AbortSignal.timeout(12_000)]);
  const links = await publishedLinks(ctx.client, run, discovery).catch(() => new Map<string, string>());
  const unavailable = await deliverLinks(ctx, links);
  if (unavailable && !ctx.signal.aborted) await sendDownloadNotice(ctx, run.conversationId);
}

async function deliverLinks(ctx: DocumentDelivery, links: Map<string, string>) {
  let unavailable = false;
  for (const [key, link] of links) {
    if (ctx.signal.aborted) break;
    if (ctx.chat.deliveredDocuments?.includes(key)) continue;
    const delivered = await sendOne(ctx, link);
    if (ctx.signal.aborted) break;
    if (!delivered) { unavailable = true; continue; }
    (ctx.chat.deliveredDocuments ??= []).push(key);
    await ctx.persist();
  }
  return unavailable;
}

function sendDownloadNotice(ctx: DocumentDelivery, conversationId: string) {
  const url = webChatLink(ctx.webUrl, conversationId);
  return ctx.api.send(ctx.chatId, "Sebagian file tidak dapat dilampirkan di Telegram. Buka percakapan di Viper untuk mengunduhnya.",
    url ? [[{ text: "Buka di Viper", url }]] : undefined);
}

async function sendOne(ctx: DocumentDelivery, link: string): Promise<boolean> {
  try {
    const file = await ctx.client.downloadArtifact?.(link, ctx.signal);
    if (!file || ctx.signal.aborted) return false;
    await ctx.api.sendDocument!(ctx.chatId, file, ctx.signal);
    return true;
  } catch { return false; }
}

/** Download links of a finished run, keyed by file. */
export async function publishedLinks(client: TelegramEngineClient, run: ArtifactRun, signal: AbortSignal): Promise<Map<string, string>> {
  const ids = await resultIds(client, run, signal);
  const links = new Map<string, string>();
  let cursor: string | undefined;
  while (ids.size > 0) {
    signal.throwIfAborted();
    const page = await client.conversation(run.conversationId, { limit: 100, ...(cursor ? { cursor } : {}), signal });
    addLinks(page.messages, ids, links);
    if (!page.nextCursor || cursor === page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return links;
}

async function resultIds(client: TelegramEngineClient, run: ArtifactRun, signal: AbortSignal) {
  const ids = new Set<string>();
  if (!(run.lastEventSequence > 0)) return ids;
  for await (const { event } of client.events(run.runId, { signal })) {
    if (event.sequence > run.lastEventSequence) break;
    const id = event.payload.resultMessageId;
    if (event.type === "tool.completed" && event.runId === run.runId && event.conversationId === run.conversationId && typeof id === "string") ids.add(id);
    if (event.sequence === run.lastEventSequence) break;
  }
  return ids;
}

function addLinks(messages: readonly PublicMessage[], ids: Set<string>, links: Map<string, string>) {
  for (const msg of messages) {
    if (!ids.delete(msg.id) || msg.role !== "tool" || msg.outcome !== "success") continue;
    for (const block of msg.content) if (block.type === "json") addDownloads(block.data, links);
  }
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

function downloadsOf(data: unknown): readonly unknown[] {
  const item = record(data);
  const downloads = item?.downloads ?? record(item?.structuredContent)?.downloads;
  return Array.isArray(downloads) ? downloads : [];
}

function addDownloads(data: unknown, links: Map<string, string>) {
  for (const file of downloadsOf(data)) {
    const link = record(file)?.downloadUrl;
    if (typeof link !== "string" || !validDownloadPath(link)) continue;
    const [, , workspace, , ...filePath] = link.split("/");
    const key = `${workspace}/${filePath.join("/")}`;
    links.set(key, link);
  }
}

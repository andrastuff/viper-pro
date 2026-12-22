import http from "node:http";
import https from "node:https";
import type { ClaudeCredentialsManager } from "./credentials.js";

const BILLING_HEADER = "x-anthropic-billing-header: cc_version=2.1.331.49f; cc_entrypoint=sdk-cli;";
export const CLAUDE_USER_AGENT = "claude-cli/2.1.331 (external, sdk-cli)";
export const CLAUDE_BETAS = [
  "claude-code-20250219",
  "oauth-2025-04-20",
  "interleaved-thinking-2025-05-14",
  "context-management-2025-06-27",
  "per-turn-control-2026-07-01",
  "mid-conversation-tool-changes-2026-07-01",
  "inline-tools-2026-09-15",
  "advisor-tool-2026-03-01",
  "thinking-token-count-2026-05-13",
  "advanced-tool-use-2025-11-20",
  "effort-2025-11-24",
  "extended-cache-ttl-2025-04-11",
].join(",");

export interface ProxyContext {
  readonly manager: ClaudeCredentialsManager;
}

/** Bound local SDK request bodies before buffering them in the bridge process. */
export async function readBridgeBody(req: http.IncomingMessage, res: http.ServerResponse): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const data = Buffer.from(chunk);
    size += data.length;
    if (size > 16 * 1024 * 1024) {
      res.writeHead(413, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { type: "request_too_large", message: "Request body too large" } }));
      req.resume();
      return null;
    }
    chunks.push(data);
  }
  return Buffer.concat(chunks);
}

function adjustSystemPrompt(body: Record<string, unknown>): void {
  const prefix = `${BILLING_HEADER}\n\n`;
  if (typeof body.system === "string") {
    if (!body.system.includes("x-anthropic-billing-header")) body.system = prefix + body.system;
  } else if (Array.isArray(body.system)) {
    const hasBilling = body.system.some(
      (item: { text?: unknown }) => typeof item?.text === "string" && item.text.includes("x-anthropic-billing-header"),
    );
    if (!hasBilling) body.system.unshift({ type: "text", text: BILLING_HEADER });
  } else {
    body.system = BILLING_HEADER;
  }
}

function adjustThinking(body: Record<string, unknown>): void {
  if (typeof body.thinking === "object" && body.thinking !== null) {
    const thinking = body.thinking as Record<string, unknown>;
    delete thinking.block_binding;
    thinking.type = "adaptive";
    thinking.display = "omitted";
  }
}

/** Used only when Anthropic's own model list cannot be read (no token, offline, error). */
export const FALLBACK_CLAUDE_MODELS: readonly { readonly id: string; readonly display_name: string }[] = [
  { id: "claude-opus-5-6", display_name: "Claude Opus 5.6" },
  { id: "claude-sonnet-5-6", display_name: "Claude Sonnet 5.6" },
  { id: "claude-sonnet-5-5", display_name: "Claude Sonnet 5.5" },
  { id: "claude-opus-5-5", display_name: "Claude Opus 5.5" },
  { id: "claude-haiku-5-5", display_name: "Claude Haiku 5.5" },
  { id: "claude-fable-5-2", display_name: "Claude Fable 5.2" },
];

const MODELS_TTL_MS = 10 * 60_000;
let modelsCache: { readonly at: number; readonly body: string } | undefined;

/** Test hook: forget the cached upstream model list. */
export function resetClaudeModelsCache(): void { modelsCache = undefined; }

/**
 * The account's real model list from Anthropic (GET /v1/models with the Claude Pro token), so a newly released model shows
 * up in the Web picker and Telegram /model without a code change. The list was hard-coded before, so Claude 5.6 stayed
 * invisible although the account could already use it (2026-12-23). Cached for 10 minutes; any failure falls back to the
 * built-in list, never to an error, because the picker must keep working offline.
 */
export async function handleModelsRoute(res: http.ServerResponse, ctx?: ProxyContext, fetcher: typeof fetch = fetch): Promise<void> {
  const body = await liveModelsBody(ctx, fetcher) ?? JSON.stringify({ data: FALLBACK_CLAUDE_MODELS });
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(body);
}

async function liveModelsBody(ctx: ProxyContext | undefined, fetcher: typeof fetch): Promise<string | undefined> {
  if (modelsCache && Date.now() - modelsCache.at < MODELS_TTL_MS) return modelsCache.body;
  const token = await ctx?.manager.getToken().catch(() => null);
  if (!token) return undefined;
  try {
    const res = await fetcher("https://api.anthropic.com/v1/models?limit=100", {
      headers: { authorization: `Bearer ${token}`, "user-agent": CLAUDE_USER_AGENT, "x-app": "cli",
        "anthropic-version": "2023-06-01", "anthropic-beta": CLAUDE_BETAS },
      signal: AbortSignal.timeout(8_000), redirect: "error",
    });
    if (!res.ok) return undefined;
    const json = (await res.json()) as { data?: unknown };
    if (!Array.isArray(json?.data) || json.data.length === 0) return undefined;
    const body = JSON.stringify({ data: json.data });
    modelsCache = { at: Date.now(), body };
    return body;
  } catch {
    return undefined;
  }
}

function normalizeApiPath(path: string): string {
  if (path.startsWith("/v1/messages") && !path.includes("beta=true")) {
    return path.includes("?") ? `${path}&beta=true` : `${path}?beta=true`;
  }
  return path;
}

/**
 * The upstream path for a /v1/messages* call: the client's own sub-route (count_tokens, batches, ...) instead of a hard-coded
 * /v1/messages, which turned count_tokens into a full generation billed to the Claude Pro quota (review 2026-11-30).
 * Only /v1/messages and simple sub-paths below it pass; anything else falls back to /v1/messages.
 */
export function messagesUpstreamPath(url: string | undefined): string {
  const pathname = (url ?? "").split("?")[0] ?? "";
  return /^\/v1\/messages(?:\/[a-z0-9_-]+){0,3}$/i.test(pathname) ? pathname : "/v1/messages";
}

const DEFAULT_PROXY_TIMEOUT_MS = 360_000;

export interface ProxyRequestOptions {
  readonly clientReq?: http.IncomingMessage;
  readonly baseUrl?: string;
  readonly timeoutMs?: number;
}

function writeProxyError(res: http.ServerResponse, status: number, type: string, message: string): void {
  if (res.writableEnded || res.destroyed) return;
  if (!res.headersSent) {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { type, message } }));
    return;
  }
  res.destroy();
}

export function proxyRequest(
  urlPath: string,
  method: string,
  headers: Record<string, string>,
  body: Buffer | null,
  clientRes: http.ServerResponse,
  options: ProxyRequestOptions = {},
): void {
  const upstream = new URL(options.baseUrl ?? "https://api.anthropic.com");
  const transport = upstream.protocol === "http:" ? http : https;
  const req = transport.request(
    {
      hostname: upstream.hostname,
      port: upstream.port ? Number(upstream.port) : upstream.protocol === "http:" ? 80 : 443,
      path: normalizeApiPath(urlPath),
      method,
      headers: { ...headers, ...(body ? { "content-length": String(body.length) } : {}) },
    },
    (proxyRes) => handleUpstreamResponse(proxyRes, req, clientRes, cleanup),
  );
  const abortUpstream = () => { if (!req.destroyed) req.destroy(); };
  const onClientClose = () => { if (!clientRes.writableEnded) abortUpstream(); cleanup(); };
  const cleanup = () => {
    clientRes.off("close", onClientClose);
    options.clientReq?.off("aborted", abortUpstream);
  };
  clientRes.on("close", onClientClose);
  options.clientReq?.on("aborted", abortUpstream);
  req.setTimeout(options.timeoutMs ?? DEFAULT_PROXY_TIMEOUT_MS, () => {
    abortUpstream();
    writeProxyError(clientRes, 504, "timeout_error", "Upstream request timed out");
    cleanup();
  });
  req.on("error", (err) => {
    writeProxyError(clientRes, 502, "proxy_error", err.message);
    cleanup();
  });
  if (body) req.write(body);
  req.end();
}

function handleUpstreamResponse(
  proxyRes: http.IncomingMessage,
  upstreamReq: http.ClientRequest,
  clientRes: http.ServerResponse,
  cleanup: () => void,
): void {
  if (clientRes.destroyed || clientRes.writableEnded) {
    proxyRes.resume();
    if (!upstreamReq.destroyed) upstreamReq.destroy();
    cleanup();
    return;
  }
  clientRes.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
  proxyRes.on("error", () => {
    if (!upstreamReq.destroyed) upstreamReq.destroy();
    writeProxyError(clientRes, 502, "proxy_error", "Upstream stream interrupted");
    cleanup();
  });
  proxyRes.on("aborted", () => {
    if (!upstreamReq.destroyed) upstreamReq.destroy();
    if (!clientRes.writableEnded && !clientRes.destroyed) clientRes.destroy();
    cleanup();
  });
  proxyRes.on("end", cleanup);
  proxyRes.pipe(clientRes);
}

export async function handleMessagesRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: ProxyContext,
): Promise<void> {
  const token = await ctx.manager.getToken();
  if (!token) {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { type: "authentication_error", message: "Claude Pro token tidak ditemukan" } }));
    return;
  }
  const body = await readBridgeBody(req, res);
  if (body === null) return;
  const rawBody = body.toString("utf8");

  let modifiedBuffer: Buffer = Buffer.from(rawBody);
  try {
    const json = JSON.parse(rawBody) as Record<string, unknown>;
    delete json.fallbacks;
    delete json.betas;
    adjustSystemPrompt(json);
    adjustThinking(json);
    modifiedBuffer = Buffer.from(JSON.stringify(json));
  } catch {
    // Pass raw if unparseable
  }

  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${token}`,
    "user-agent": CLAUDE_USER_AGENT,
    "x-app": "cli",
    "anthropic-version": "2023-06-01",
    "anthropic-beta": CLAUDE_BETAS,
    "anthropic-dangerous-direct-browser-access": "true",
    accept: typeof req.headers.accept === "string" ? req.headers.accept : "application/json",
  };
  proxyRequest(messagesUpstreamPath(req.url), "POST", headers, modifiedBuffer, res, { clientReq: req });
}

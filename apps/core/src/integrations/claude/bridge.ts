import http from "node:http";
import https from "node:https";
import type { ClaudeCredentialsManager } from "./credentials.js";

const BILLING_HEADER = "x-anthropic-billing-header: cc_version=2.1.331.49f; cc_entrypoint=sdk-cli;";
const CLAUDE_USER_AGENT = "claude-cli/2.1.331 (external, sdk-cli)";
const CLAUDE_BETAS = [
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

interface ProxyContext {
  readonly manager: ClaudeCredentialsManager;
}

function adjustModel(model: string): string {
  if (model.includes("opus")) return "claude-opus-5-5";
  if (model.includes("haiku")) return "claude-haiku-5-5";
  if (model.includes("sonnet")) return "claude-sonnet-5-5";
  return "claude-sonnet-5-5";
}

function adjustSystemPrompt(body: Record<string, unknown>): void {
  const prefix = `${BILLING_HEADER}\n\n`;
  if (typeof body.system === "string") {
    if (!body.system.includes("x-anthropic-billing-header")) {
      body.system = prefix + body.system;
    }
  } else if (Array.isArray(body.system)) {
    const hasBilling = body.system.some(
      (item: { text?: unknown }) => typeof item?.text === "string" && item.text.includes("x-anthropic-billing-header"),
    );
    if (!hasBilling) {
      body.system.unshift({ type: "text", text: BILLING_HEADER });
    }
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

function handleModelsRoute(res: http.ServerResponse): void {
  const models = {
    data: [
      { id: "claude-sonnet-5-5", display_name: "Claude 3.7 Sonnet (Claude Pro)" },
      { id: "claude-opus-5-5", display_name: "Claude Opus 5.5 (Claude Pro)" },
      { id: "claude-haiku-5-5", display_name: "Claude 3.5 Haiku (Claude Pro)" },
      { id: "claude-3-5-sonnet-20241022", display_name: "Claude 3.5 Sonnet (Claude Pro)" },
      { id: "claude-3-opus-20240229", display_name: "Claude 3 Opus (Claude Pro)" },
    ],
  };
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(models));
}

function normalizeApiPath(path: string): string {
  if (path.startsWith("/v1/messages") && !path.includes("beta=true")) {
    return path.includes("?") ? `${path}&beta=true` : `${path}?beta=true`;
  }
  return path;
}

function proxyRequest(
  urlPath: string,
  method: string,
  headers: Record<string, string>,
  body: Buffer | null,
  clientRes: http.ServerResponse,
): void {
  const targetPath = normalizeApiPath(urlPath);
  const req = https.request(
    {
      hostname: "api.anthropic.com",
      port: 443,
      path: targetPath,
      method,
      headers: {
        ...headers,
        ...(body ? { "content-length": String(body.length) } : {}),
      },
    },
    (proxyRes) => {
      clientRes.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
      proxyRes.pipe(clientRes);
    },
  );
  req.on("error", (err) => {
    clientRes.writeHead(502, { "Content-Type": "application/json" });
    clientRes.end(JSON.stringify({ error: { type: "proxy_error", message: err.message } }));
  });
  if (body) req.write(body);
  req.end();
}

async function handleMessagesRoute(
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
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const rawBody = Buffer.concat(chunks).toString("utf8");

  let modifiedBuffer: Buffer = Buffer.from(rawBody);
  try {
    const json = JSON.parse(rawBody) as Record<string, unknown>;
    if (typeof json.model === "string") json.model = adjustModel(json.model);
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
  proxyRequest("/v1/messages", "POST", headers, modifiedBuffer, res);
}

export class ClaudeBridgeServer {
  private server: http.Server | null = null;
  private port = 0;
  private readonly ctx: ProxyContext;

  constructor(manager: ClaudeCredentialsManager) {
    this.ctx = { manager };
  }

  public get url(): string {
    return this.port ? `http://127.0.0.1:${this.port}` : "";
  }

  public async start(preferredPort = 47291): Promise<string> {
    if (this.server) return this.url;
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        const url = req.url ?? "";
        if (url.startsWith("/api/hello")) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: "ok" }));
        } else if (url.startsWith("/v1/models")) {
          handleModelsRoute(res);
        } else if (url.startsWith("/v1/messages") && req.method === "POST") {
          void handleMessagesRoute(req, res, this.ctx);
        } else {
          void this.handleFallback(req, res, url);
        }
      });

      srv.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE" && preferredPort !== 0) {
          void this.start(0).then(resolve, reject);
        } else {
          reject(err);
        }
      });

      srv.listen(preferredPort, "127.0.0.1", () => {
        const addr = srv.address();
        this.port = typeof addr === "object" && addr ? addr.port : preferredPort;
        this.server = srv;
        process.env.ANTHROPIC_BASE_URL = this.url;
        process.env.ANTHROPIC_API_KEY = "claude-pro-active";
        resolve(this.url);
      });
    });
  }

  private async handleFallback(req: http.IncomingMessage, res: http.ServerResponse, url: string): Promise<void> {
    const token = await this.ctx.manager.getToken();
    const headers: Record<string, string> = {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      "user-agent": CLAUDE_USER_AGENT,
      "x-app": "cli",
      "anthropic-version": "2023-06-01",
      "anthropic-beta": CLAUDE_BETAS,
      "anthropic-dangerous-direct-browser-access": "true",
    };
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    proxyRequest(url, req.method ?? "GET", headers, chunks.length > 0 ? Buffer.concat(chunks) : null, res);
  }

  public async stop(): Promise<void> {
    if (!this.server) return;
    if (process.env.ANTHROPIC_BASE_URL === this.url) delete process.env.ANTHROPIC_BASE_URL;
    if (process.env.ANTHROPIC_API_KEY === "claude-pro-active") delete process.env.ANTHROPIC_API_KEY;
    const srv = this.server;
    this.server = null;
    this.port = 0;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

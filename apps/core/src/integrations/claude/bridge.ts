import http from "node:http";
import type { ClaudeCredentialsManager } from "./credentials.js";
import {
  CLAUDE_BETAS,
  CLAUDE_USER_AGENT,
  handleMessagesRoute,
  handleModelsRoute,
  proxyRequest,
  readBridgeBody,
  type ProxyContext,
} from "./bridge-proxy.js";

/**
 * The bridge attaches the account's Claude Pro token to every request, and loopback alone does not keep strangers out:
 * any web page open in a browser on this machine can send requests to 127.0.0.1 (a no-CORS POST with text/plain needs
 * no preflight and still runs), and DNS rebinding can even make the browser read the answers. Viper's own clients are
 * server-side SDK calls, which send no Origin header and address the bridge by its loopback host, so both are required.
 */
function refuseForeign(req: http.IncomingMessage, port: number): string | null {
  if (req.headers.origin !== undefined) return "Browser requests are not accepted by the Claude Pro bridge.";
  const host = (req.headers.host ?? "").toLowerCase();
  const allowed = [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`];
  if (!allowed.includes(host)) return "Unexpected Host header for the Claude Pro bridge.";
  return null;
}

const SENTINEL_API_KEYS = new Set(["claude-pro-active", "not-configured"]);

interface EnvBackup {
  readonly apiKey: string | undefined;
  readonly baseUrl: string | undefined;
}

function realApiKeyOf(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed || SENTINEL_API_KEYS.has(trimmed)) return undefined;
  return trimmed;
}

export class ClaudeBridgeServer {
  private server: http.Server | null = null;
  private startPromise: Promise<string> | null = null;
  private port = 0;
  private envBackup: EnvBackup | null = null;
  private readonly ctx: ProxyContext;

  constructor(manager: ClaudeCredentialsManager) {
    this.ctx = { manager };
  }

  public get url(): string {
    return this.port ? `http://127.0.0.1:${this.port}` : "";
  }

  public get isRunning(): boolean {
    return Boolean(this.server);
  }

  public get isStarting(): boolean {
    return this.startPromise !== null;
  }

  public getOriginalApiKey(): string | undefined {
    if (this.envBackup) return realApiKeyOf(this.envBackup.apiKey);
    return realApiKeyOf(process.env.ANTHROPIC_API_KEY);
  }

  public hasOriginalApiKey(): boolean {
    return Boolean(this.getOriginalApiKey());
  }

  private captureAndApplyEnv(): void {
    if (!this.envBackup && process.env.ANTHROPIC_API_KEY !== "claude-pro-active") {
      this.envBackup = {
        apiKey: process.env.ANTHROPIC_API_KEY,
        baseUrl: process.env.ANTHROPIC_BASE_URL,
      };
    }
    process.env.ANTHROPIC_BASE_URL = this.url;
    process.env.ANTHROPIC_API_KEY = "claude-pro-active";
  }

  private restoreEnv(): void {
    const backup = this.envBackup;
    this.envBackup = null;
    if (process.env.ANTHROPIC_BASE_URL === this.url) {
      if (backup?.baseUrl !== undefined) process.env.ANTHROPIC_BASE_URL = backup.baseUrl;
      else delete process.env.ANTHROPIC_BASE_URL;
    }
    if (process.env.ANTHROPIC_API_KEY === "claude-pro-active") {
      if (backup?.apiKey !== undefined) process.env.ANTHROPIC_API_KEY = backup.apiKey;
      else delete process.env.ANTHROPIC_API_KEY;
    }
  }

  public async start(preferredPort = 47291): Promise<string> {
    if (this.server) return this.url;
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.listen(preferredPort).finally(() => {
      this.startPromise = null;
    });
    return this.startPromise;
  }

  private listen(preferredPort: number): Promise<string> {
    return new Promise((resolve, reject) => {
      const srv = http.createServer((req, res) => {
        const url = req.url ?? "";
        const refused = refuseForeign(req, this.port);
        if (refused) {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { type: "permission_error", message: refused } }));
          return;
        }
        if (url.startsWith("/api/hello")) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: "ok" }));
        } else if (url.startsWith("/v1/models")) {
          void handleModelsRoute(res, this.ctx).catch(() => res.destroy());
        } else if (url.startsWith("/v1/messages") && req.method === "POST") {
          void handleMessagesRoute(req, res, this.ctx).catch(() => res.destroy());
        } else {
          void this.handleFallback(req, res, url).catch(() => res.destroy());
        }
      });

      srv.on("error", (err: NodeJS.ErrnoException) => {
        if (err.code === "EADDRINUSE" && preferredPort !== 0) {
          void this.listen(0).then(resolve, reject);
        } else {
          reject(err);
        }
      });

      srv.listen(preferredPort, "127.0.0.1", () => {
        const addr = srv.address();
        this.port = typeof addr === "object" && addr ? addr.port : preferredPort;
        this.server = srv;
        this.captureAndApplyEnv();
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
    const body = await readBridgeBody(req, res);
    if (body === null) return;
    proxyRequest(url, req.method ?? "GET", headers, body.length > 0 ? body : null, res, { clientReq: req });
  }

  /** `force` also drops open connections: at process shutdown a held stream must not delay the exit. */
  public async stop(force = false): Promise<void> {
    if (this.startPromise) await this.startPromise.catch(() => undefined);
    if (!this.server) return;
    this.restoreEnv();
    const srv = this.server;
    this.server = null;
    this.port = 0;
    await new Promise<void>((resolve) => {
      srv.close(() => resolve());
      if (force) srv.closeAllConnections();
    });
  }
}

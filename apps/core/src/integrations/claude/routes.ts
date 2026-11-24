import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { bearer, fail } from "../../auth/http.js";
import type { Account, AuthStore } from "../../auth/store.js";
import type { DynamicModelManager } from "../../models/dynamic.js";
import { ClaudeBridgeServer } from "./bridge.js";
import { ClaudeCredentialsManager, detectSystemClaude, generateClaudeAuthUrl } from "./credentials.js";

export const CLAUDE_BASE = "/api/pro/integrations/claude";

export interface ClaudeRouteDeps {
  readonly store: Pick<AuthStore, "identify">;
  readonly workspaceRoot: string;
  readonly models?: Pick<DynamicModelManager, "getCatalog" | "selectModel" | "configured" | "refreshCatalog">;
}

type Handler = (account: Account, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

function withAuth(deps: ClaudeRouteDeps, handler: Handler, sessionOnly = true) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = bearer(request) ?? "";
    const account = await deps.store.identify(token);
    if (!account?.onboarded) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    if (sessionOnly && !token.startsWith("vps_")) {
      return fail(reply, 403, "SESSION_REQUIRED", "Only a signed-in browser session can do this.");
    }
    return handler(account, request, reply);
  };
}

let activeBridge: ClaudeBridgeServer | null = null;
let activeManager: ClaudeCredentialsManager | null = null;

export function getClaudeBridge(workspaceRoot: string): { manager: ClaudeCredentialsManager; bridge: ClaudeBridgeServer } {
  if (!activeManager) activeManager = new ClaudeCredentialsManager(workspaceRoot);
  if (!activeBridge) activeBridge = new ClaudeBridgeServer(activeManager);
  return { manager: activeManager, bridge: activeBridge };
}

export function isClaudeProActive(): boolean {
  return Boolean(activeManager?.getCredentials()?.accessToken);
}

async function checkMcpStatus(root: string): Promise<boolean> {
  try {
    const raw = await fs.readFile(path.join(root, ".mcp.json"), "utf8");
    const parsed = JSON.parse(raw) as { mcpServers?: Record<string, unknown> };
    return Boolean(parsed.mcpServers?.viper);
  } catch {
    return false;
  }
}

function resolveSubscription(creds: ReturnType<ClaudeCredentialsManager["getCredentials"]>): string | undefined {
  if (creds?.subscriptionType) return creds.subscriptionType;
  return creds?.accessToken ? "pro" : undefined;
}

function resolveActiveModel(models: ClaudeRouteDeps["models"]): string {
  const catalog = models?.getCatalog();
  return catalog?.current.provider === "anthropic" ? catalog.current.model : "";
}

async function readStatus(deps: ClaudeRouteDeps) {
  const { manager } = getClaudeBridge(deps.workspaceRoot);
  const creds = manager.getCredentials();
  const detection = await detectSystemClaude();
  const mcpConnected = await checkMcpStatus(deps.workspaceRoot);
  const hasToken = Boolean(creds?.accessToken);

  return {
    connected: hasToken || mcpConnected,
    proConnected: hasToken,
    subscriptionType: resolveSubscription(creds),
    source: creds?.source,
    detected: detection.detected,
    detectedSource: detection.source,
    detectedSubscription: detection.subscriptionType,
    authUrl: generateClaudeAuthUrl(),
    models: [
      { id: "claude-sonnet-5-5", name: "Claude 3.7 Sonnet", badge: "Recommended", description: "Flagship, terbaik untuk coding & penalaran umum" },
      { id: "claude-opus-5-5", name: "Claude Opus 5.5", badge: "Flagship", description: "Penalaran arsitektur sistem & masalah mendalam" },
      { id: "claude-haiku-5-5", name: "Claude 3.5 Haiku", badge: "Fast", description: "Respons super cepat, latensi terendah & hemat kuota" },
      { id: "claude-3-5-sonnet-20241022", name: "Claude 3.5 Sonnet", badge: "Popular", description: "Model Claude 3.5 Sonnet stabil dan serbaguna" },
      { id: "claude-3-opus-20240229", name: "Claude 3 Opus", badge: "Deep", description: "Penalaran dan analisis dokumen panjang" },
    ],
    activeModel: resolveActiveModel(deps.models),
    mcpConnected,
    mcpConfigPath: path.join(deps.workspaceRoot, ".mcp.json"),
    launcherPath: path.join(deps.workspaceRoot, "scripts", "mcp-stdio.mjs"),
    toolsCount: 18,
    workspaceRoot: deps.workspaceRoot,
  };
}

async function handleConnectPro(deps: ClaudeRouteDeps, req: FastifyRequest) {
  const { manager, bridge } = getClaudeBridge(deps.workspaceRoot);
  const body = (req.body ?? {}) as { token?: unknown; code?: unknown };
  const rawInput = typeof body.code === "string" && body.code.trim()
    ? body.code.trim()
    : (typeof body.token === "string" ? body.token.trim() : "");

  if (rawInput) {
    await manager.connectManual(rawInput);
  } else {
    const connected = await manager.connectFromSystem();
    if (!connected) throw new Error("Tidak menemukan kredensial Claude Pro di sistem");
  }

  await bridge.start();
  if (deps.models) {
    await deps.models.refreshCatalog(true);
    deps.models.selectModel("anthropic", "claude-sonnet-5-5");
  }
  return readStatus(deps);
}

async function handleDisconnect(deps: ClaudeRouteDeps) {
  const { manager, bridge } = getClaudeBridge(deps.workspaceRoot);
  await bridge.stop();
  await manager.disconnect();
  return readStatus(deps);
}

async function handleActivateModel(deps: ClaudeRouteDeps, req: FastifyRequest) {
  const body = (req.body ?? {}) as { model?: unknown };
  const model = typeof body.model === "string" && body.model.trim() ? body.model.trim() : "claude-sonnet-5-5";
  if (deps.models) {
    deps.models.selectModel("anthropic", model);
  }
  return { ok: true, activeModel: model };
}

export async function initClaudeIntegration(workspaceRoot: string): Promise<void> {
  const { manager, bridge } = getClaudeBridge(workspaceRoot);
  const saved = await manager.init();
  if (saved?.accessToken) {
    await bridge.start().catch((err) => console.error("Failed to auto-start Claude Pro bridge:", err));
  }
}

export function registerClaudeRoutes(app: FastifyInstance, deps: ClaudeRouteDeps) {
  void initClaudeIntegration(deps.workspaceRoot);
  app.get(CLAUDE_BASE, withAuth(deps, async () => readStatus(deps), false));
  app.post(`${CLAUDE_BASE}/connect-pro`, withAuth(deps, async (_acc, req) => handleConnectPro(deps, req)));
  app.post(`${CLAUDE_BASE}/disconnect`, withAuth(deps, async () => handleDisconnect(deps)));
  app.post(`${CLAUDE_BASE}/activate-model`, withAuth(deps, async (_acc, req) => handleActivateModel(deps, req)));
}

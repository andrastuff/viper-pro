import fs from "node:fs/promises";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { bearer, fail } from "../../auth/http.js";
import type { Account, AuthStore } from "../../auth/store.js";
import type { DynamicModelManager } from "../../models/dynamic.js";
import { ClaudeBridgeServer } from "./bridge.js";
import { ClaudeCredentialsManager, detectSystemClaude, generateClaudeAuthUrl, type ClaudeAuthMode } from "./credentials.js";
import STANDARD_MODELS from "../../models/standard-models.json" with { type: "json" };

export const CLAUDE_BASE = "/api/pro/integrations/claude";

export interface ClaudeRouteDeps {
  readonly store: Pick<AuthStore, "identify">;
  readonly workspaceRoot: string;
  readonly models?: Pick<DynamicModelManager, "getCatalog" | "selectModel" | "configured" | "refreshCatalog"> & {
    readonly rebindCurrent?: () => void;
  };
}

type Handler = (account: Account, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

function isAllowedAccountSession(account: Account | null | undefined, token: string): account is Account {
  if (!account) return false;
  if (account.onboarded) return true;
  return account.role === "owner" && token.startsWith("vps_");
}

function withAuth(deps: ClaudeRouteDeps, handler: Handler, sessionOnly = true) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = bearer(request) ?? "";
    const account = await deps.store.identify(token);
    if (!isAllowedAccountSession(account, token)) return fail(reply, 401, "AUTHENTICATION_REQUIRED", "Sign in again.");
    if (sessionOnly && !token.startsWith("vps_")) {
      return fail(reply, 403, "SESSION_REQUIRED", "Only a signed-in browser session can do this.");
    }
    if (account.role !== "owner") {
      return fail(reply, 403, "OWNER_REQUIRED", "Only the workspace owner can manage this integration.");
    }
    return handler(account, request, reply);
  };
}

let activeBridge: ClaudeBridgeServer | null = null;
let activeManager: ClaudeCredentialsManager | null = null;
let activeWorkspace: string | null = null;

function workspaceHasActiveCredentials() {
  return Boolean(activeBridge?.isRunning || activeBridge?.isStarting || activeManager?.getCredentials());
}

export function getClaudeBridge(workspaceRoot: string): { manager: ClaudeCredentialsManager; bridge: ClaudeBridgeServer } {
  const resolved = path.resolve(workspaceRoot);
  if (activeWorkspace !== null && activeWorkspace !== resolved) {
    if (workspaceHasActiveCredentials()) {
      throw new Error("Claude integration is already bound to a different workspace in this process");
    }
    activeManager = null;
    activeBridge = null;
    activeWorkspace = null;
  }
  if (!activeManager) {
    activeWorkspace = resolved;
    activeManager = new ClaudeCredentialsManager(resolved);
  }
  if (!activeBridge) activeBridge = new ClaudeBridgeServer(activeManager);
  return { manager: activeManager, bridge: activeBridge };
}

export function isClaudeProActive(): boolean {
  return Boolean(activeManager?.getCredentials()?.accessToken && activeBridge?.isRunning);
}

export type ActiveClaudeAuthSource = "claude_pro" | "api_key" | "none";

export function resolveActiveAuthSource(
  proConnected: boolean,
  hasEnvApiKey: boolean,
  authMode: ClaudeAuthMode,
): ActiveClaudeAuthSource {
  if (proConnected && authMode !== "api_key") return "claude_pro";
  if (hasEnvApiKey) return "api_key";
  return "none";
}

/** How Claude requests are authenticated right now (same rule as the integration's status endpoint). */
export function claudeAuthSource(workspaceRoot: string): ActiveClaudeAuthSource {
  const { manager, bridge } = getClaudeBridge(workspaceRoot);
  const creds = manager.getCredentials();
  return resolveActiveAuthSource(Boolean(creds?.accessToken), bridge.hasOriginalApiKey(),
    creds?.authMode === "api_key" ? "api_key" : "claude_pro");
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
  const { manager, bridge } = getClaudeBridge(deps.workspaceRoot);
  const creds = manager.getCredentials();
  const detection = await detectSystemClaude();
  const mcpConnected = await checkMcpStatus(deps.workspaceRoot);
  const hasToken = Boolean(creds?.accessToken);
  const hasEnvApiKey = bridge.hasOriginalApiKey();
  const authMode: ClaudeAuthMode = creds?.authMode === "api_key" ? "api_key" : "claude_pro";
  const activeAuthSource = resolveActiveAuthSource(hasToken, hasEnvApiKey, authMode);

  return {
    connected: hasToken || mcpConnected,
    proConnected: hasToken,
    hasEnvApiKey,
    authMode,
    activeAuthSource,
    subscriptionType: resolveSubscription(creds),
    source: creds?.source,
    detected: detection.detected,
    detectedSource: detection.source,
    detectedSubscription: detection.subscriptionType,
    authUrl: generateClaudeAuthUrl(),
    models: STANDARD_MODELS.anthropic,
    activeModel: resolveActiveModel(deps.models),
    mcpConnected,
    mcpConfigPath: path.join(deps.workspaceRoot, ".mcp.json"),
    launcherPath: path.join(deps.workspaceRoot, "scripts", "mcp-stdio.mjs"),
    toolsCount: 18,
    workspaceRoot: deps.workspaceRoot,
  };
}

function preferredAnthropicModel(models: ClaudeRouteDeps["models"]): string {
  const catalog = models?.getCatalog();
  if (catalog?.current.provider === "anthropic" && catalog.current.model) {
    return catalog.current.model;
  }
  return "claude-sonnet-5-5";
}

function selectAnthropicWithFallback(models: ClaudeRouteDeps["models"]): void {
  if (!models) return;
  const preferred = preferredAnthropicModel(models);
  const firstResult = models.selectModel("anthropic", preferred);
  if (!firstResult.ok) {
    const firstModel = models.getCatalog().providers.find((p) => p.id === "anthropic")?.models[0]?.id;
    if (firstModel && firstModel !== preferred) models.selectModel("anthropic", firstModel);
  }
  models.rebindCurrent?.();
}

async function applyClaudeAuthMode(deps: ClaudeRouteDeps, mode: ClaudeAuthMode, switchToAnthropic: boolean): Promise<void> {
  const { bridge } = getClaudeBridge(deps.workspaceRoot);
  if (mode === "api_key") {
    await bridge.stop();
    if (deps.models) {
      await deps.models.refreshCatalog(true);
      if (switchToAnthropic) selectAnthropicWithFallback(deps.models);
      else deps.models.rebindCurrent?.();
    }
    return;
  }

  await bridge.start();
  if (deps.models) {
    await deps.models.refreshCatalog(true);
    selectAnthropicWithFallback(deps.models);
  }
}

function parseConnectBody(body: unknown, hasEnvKey: boolean): { readonly rawInput: string; readonly mode: ClaudeAuthMode } {
  const b = (body ?? {}) as { code?: unknown; token?: unknown; mode?: unknown };
  const rawCode = typeof b.code === "string" ? b.code.trim() : "";
  const rawToken = typeof b.token === "string" ? b.token.trim() : "";
  const mode: ClaudeAuthMode = b.mode === "api_key" && hasEnvKey ? "api_key" : "claude_pro";
  return { rawInput: rawCode || rawToken, mode };
}

async function handleConnectPro(deps: ClaudeRouteDeps, req: FastifyRequest, reply: FastifyReply) {
  const { manager, bridge } = getClaudeBridge(deps.workspaceRoot);
  const { rawInput, mode } = parseConnectBody(req.body, bridge.hasOriginalApiKey());

  try {
    if (rawInput) {
      await manager.connectManual(rawInput, mode);
    } else if (!(await manager.connectFromSystem(mode))) {
      return fail(reply, 400, "CLAUDE_CREDENTIALS_NOT_FOUND", "Tidak menemukan kredensial Claude Pro di perangkat.");
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Gagal menghubungkan akun Claude Pro.";
    return fail(reply, 400, "CLAUDE_CONNECT_FAILED", message);
  }

  await applyClaudeAuthMode(deps, mode, mode === "claude_pro");
  return readStatus(deps);
}

async function handleSwitchAuth(deps: ClaudeRouteDeps, req: FastifyRequest, reply: FastifyReply) {
  const { manager, bridge } = getClaudeBridge(deps.workspaceRoot);
  const body = (req.body ?? {}) as { mode?: unknown };
  if (body.mode !== "claude_pro" && body.mode !== "api_key") {
    return fail(reply, 400, "INVALID_AUTH_MODE", "Mode autentikasi harus 'claude_pro' atau 'api_key'.");
  }
  if (body.mode === "claude_pro" && !manager.getCredentials()?.accessToken) {
    return fail(reply, 400, "CLAUDE_PRO_NOT_CONNECTED", "Akun Claude Pro belum terhubung.");
  }
  if (body.mode === "api_key" && !bridge.hasOriginalApiKey()) {
    return fail(reply, 400, "ENV_API_KEY_MISSING", "API key Anthropic tidak tersedia.");
  }

  await manager.setAuthMode(body.mode);
  await applyClaudeAuthMode(deps, body.mode, true);
  return readStatus(deps);
}

async function handleDisconnect(deps: ClaudeRouteDeps) {
  const { manager, bridge } = getClaudeBridge(deps.workspaceRoot);
  await bridge.stop();
  await manager.disconnect();
  if (deps.models) {
    await deps.models.refreshCatalog(true);
    deps.models.rebindCurrent?.();
  }
  return readStatus(deps);
}

async function handleActivateModel(deps: ClaudeRouteDeps, req: FastifyRequest, reply: FastifyReply) {
  const body = (req.body ?? {}) as { model?: unknown };
  const model = typeof body.model === "string" && body.model.trim() ? body.model.trim() : "claude-sonnet-5-5";
  if (deps.models) {
    const res = deps.models.selectModel("anthropic", model);
    if (!res.ok) return fail(reply, 400, res.code ?? "MODEL_SELECTION_FAILED", res.message ?? "Gagal memilih model.");
    deps.models.rebindCurrent?.();
  }
  return { ok: true, activeModel: model };
}

export async function initClaudeIntegration(workspaceRoot: string): Promise<void> {
  const { manager, bridge } = getClaudeBridge(workspaceRoot);
  const saved = await manager.init();
  if (saved?.accessToken && saved.authMode !== "api_key") {
    await bridge.start().catch((err) => console.error("Failed to auto-start Claude Pro bridge:", err));
  }
}

/** A listening bridge keeps the Node process alive: without this, systemd had to SIGKILL the core after 90 s on every restart. */
export async function stopClaudeIntegration(): Promise<void> {
  await activeBridge?.stop(true);
}

export function registerClaudeRoutes(app: FastifyInstance, deps: ClaudeRouteDeps) {
  void initClaudeIntegration(deps.workspaceRoot);
  app.get(CLAUDE_BASE, withAuth(deps, async () => readStatus(deps), false));
  app.post(`${CLAUDE_BASE}/connect-pro`, withAuth(deps, async (_acc, req, reply) => handleConnectPro(deps, req, reply)));
  app.post(`${CLAUDE_BASE}/switch-auth`, withAuth(deps, async (_acc, req, reply) => handleSwitchAuth(deps, req, reply)));
  app.post(`${CLAUDE_BASE}/disconnect`, withAuth(deps, async () => handleDisconnect(deps)));
  app.post(`${CLAUDE_BASE}/activate-model`, withAuth(deps, async (_acc, req, reply) => handleActivateModel(deps, req, reply)));
}

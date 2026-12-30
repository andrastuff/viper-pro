 import os from "node:os";
import path from "node:path";
import type { FastifyInstance } from "fastify";
import type { AppConfig } from "../config/env.js";
import type { DynamicModelManager } from "../models/dynamic.js";
import { SecretBox } from "./crypto.js";
import { loadStoredKeys } from "./model-keys.js";
import { LoginLimiter } from "./rate-limit.js";
import { registerAuthRoutes } from "./routes.js";
import { SetupCodes } from "./setup-code.js";
import type { AuthStore } from "./store.js";
import { AnalystInboxes } from "../analyst/inbox.js";
import { analystServices } from "../analyst/services.js";
import { createEmailChannel } from "../channels/email/index.js";
import { createElevenLabsChannel } from "../channels/elevenlabs/index.js";
import { createTelegramChannel } from "../channels/telegram/index.js";
import type { SupervisorDeps } from "../channels/telegram/supervisor.js";
import { GoogleCredentials } from "../integrations/google/credentials.js";
import { McpOAuth } from "../integrations/mcp/oauth.js";
import { registerClaudeRoutes } from "../integrations/claude/routes.js";

/**
 * Account start-up (PLAN-AUTH-ONBOARDING): load model keys saved by the wizard before the model binding is created,
 * and, while there is no owner, issue the one-time setup code (terminal + .viper/state/setup-code.json).
 */
export async function prepareAccounts(accounts: AuthStore, config: AppConfig, agent?: (inboxes: AnalystInboxes) => SupervisorDeps["agent"]) {
  const box = new SecretBox(process.env.VIPER_SECRET_KEY?.trim() || config.cursorSecret);
  await loadStoredKeys(accounts, box);
  const codes = new SetupCodes(SetupCodes.fileFor(config.workspaceRoot));
  const setupCode = async () => { const issued = await codes.issue(); if (issued) logSetupCode(issued); };
  if (!(await accounts.owner())) await setupCode();
  const limiter = new LoginLimiter();
  const codeRequired = config.database.driver === "sqlite" || setupExposed(config);
  const inboxes = new AnalystInboxes(path.join(config.workspaceRoot, ".viper", "analyst-inbox"));
  inboxes.startSweeping();
  const audience = agent?.(inboxes);
  // PLAN-CHANNELS: per-user Telegram bots talk to this core over loopback HTTP with each account's own API token.
  const telegram = createTelegramChannel({ store: accounts, box, coreUrl: `http://127.0.0.1:${config.listen.port}`,
    inboundDir: path.join(config.workspaceRoot, "input"), analystInboxes: inboxes, ...(audience ? { agent: audience } : {}) });
  const email = createEmailChannel({ store: accounts, box });
  const elevenlabs = createElevenLabsChannel({ store: accounts, box });
  const google = new GoogleCredentials(accounts, box);
  const mcpOAuth = new McpOAuth(accounts, box);
  return {
    telegram, email, elevenlabs, google, mcpOAuth,
    analyst: analystServices({ skillsDir: config.skillsDir, accounts, emails: email.emails, inboxes }),
    register(app: FastifyInstance, models: Pick<DynamicModelManager, "getCatalog" | "selectModel" | "configured" | "refreshCatalog" | "rebindCurrent">,
      onGoogleChanged: (actorId?: string) => Promise<unknown>,
      oauth?: Pick<import("./http.js").AuthRouteDeps, "antigravity" | "chatgpt">) {
      registerAuthRoutes(app, { store: accounts, box, codes, limiter, models, setupCode,
        python: config.workspacePython.enabled, database: config.database.driver, codeRequired, suggestedName: osUserName(), google, onGoogleChanged,
        workspaceRoot: config.workspaceRoot, ...oauth });
      telegram.register(app);
      email.register(app);
      elevenlabs.register(app);
      registerClaudeRoutes(app, { store: accounts, workspaceRoot: config.workspaceRoot, models });
    },
  };
}

function logSetupCode(issued: { code: string; expiresAt: number }) {
  const uiPort = process.env.VIPER_UI_PORT?.trim() || "3100";
  console.log(JSON.stringify({ event: "viper_pro_setup_required", code: issued.code, open: `http://localhost:${uiPort}/setup#code=${issued.code}`,
    expiresAt: new Date(issued.expiresAt).toISOString() }));
}

const loopbackHost = (host: string) => host === "localhost" || host === "::1" || host.startsWith("127.");

/**
 * The setup code is only needed when someone other than this computer's user could reach the wizard first: the UI
 * listens beyond loopback (VIPER_UI_HOST, same root .env; default 127.0.0.1) or core itself does. Not decided from
 * request headers: X-Forwarded-For can be supplied by the client and Next keeps it.
 */
export function setupExposed(config: AppConfig, env: NodeJS.ProcessEnv = process.env): boolean {
  const publicUrl = env.VIPER_PUBLIC_URL?.trim();
  if (publicUrl) { try { if (!loopbackHost(new URL(publicUrl).hostname)) return true; } catch { return true; } }
  return !loopbackHost(env.VIPER_UI_HOST?.trim() || "127.0.0.1") || !loopbackHost(config.listen.host);
}

function osUserName(): string | undefined {
  try { return os.userInfo().username.trim().slice(0, 80) || undefined; } catch { return undefined; }
}

import type { FastifyInstance } from "fastify";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import type { SecretBox } from "../../auth/crypto.js";
import type { AuthStore } from "../../auth/store.js";
import { accountApprovalMode, approvalModeKey } from "../../auth/approval-mode.js";
import { TelegramApi } from "./api.js";
import { TelegramConnections } from "./connections.js";
import { registerTelegramRoutes } from "./routes.js";
import { BotSupervisor, type SupervisorDeps } from "./supervisor.js";
import { parseAutoContinue } from "../continue.js";
import { registerTelegramTools } from "./mcp.js";
import { createTelegramClient } from "./core-client.js";
import { telegramWebUrl } from "./controls.js";
import type { AnalystInboxes } from "../../analyst/inbox.js";
import { isAnalystActor } from "../../analyst/profile.js";

export { registerTelegramTools } from "./mcp.js";

/**
 * Wiring for core (PLAN-CHANNELS step 2). Call once at startup after the HTTP server listens:
 *   const telegram = createTelegramChannel({ store, box, coreUrl: `http://127.0.0.1:${port}` });
 *   telegram.register(app); await telegram.supervisor.startAll();   // and supervisor.stopAll() on shutdown
 * Each bot talks to core over its normal HTTP API with the account's internal API token, so every message runs as
 * that user with their workspace, approvals and audit.
 */
export function createTelegramChannel(options: {
  readonly store: AuthStore; readonly box: SecretBox; readonly coreUrl: string;
  readonly env?: NodeJS.ProcessEnv; readonly channelsEnabled?: () => boolean;
  /** Absolute workspace input/ folder for photos and documents received from Telegram. */
  readonly inboundDir?: string;
  /** Separate folders for files that members send to analyst bots. */
  readonly analystInboxes?: AnalystInboxes;
  readonly agent?: SupervisorDeps["agent"];
}) {
  const env = options.env ?? process.env;
  const webUrl = telegramWebUrl(env);
  const connections = new TelegramConnections(options.store, options.box);
  const supervisor = new BotSupervisor({
    connections,
    apiFor: token => new TelegramApi(token),
    clientFor: viperToken => createTelegramClient(options.coreUrl, viperToken),
    readApprovalMode: async accountId => (await accountApprovalMode(options.store, accountId)).mode,
    writeApprovalMode: (accountId, mode) => options.store.saveSetting(approvalModeKey(accountId), mode),
    maxAutoContinue: parseAutoContinue(env.VIPER_TELEGRAM_AUTO_CONTINUE),
    analyst: async accountId => {
      const actorId = (await options.store.byId(accountId))?.actorId;
      if (!actorId || !isAnalystActor(actorId)) return undefined;
      return options.analystInboxes ? { inbox: options.analystInboxes.of(actorId) } : {};
    },
    ...(options.agent ? { agent: options.agent } : {}),
    ...(webUrl ? { webUrl } : {}),
    ...(options.inboundDir ? { inboundDir: options.inboundDir } : {}),
  });
  return {
    connections, supervisor,
    register: (app: FastifyInstance) => registerTelegramRoutes(app, { store: options.store, connections, supervisor,
      adminFor: token => new TelegramApi(token), ...(options.channelsEnabled ? { channelsEnabled: options.channelsEnabled } : {}) }),
    registerMcp: (server: McpServer, scope?: TrustedScope) => registerTelegramTools(server,
      { connections, supervisor, store: options.store, ...(options.channelsEnabled ? { channelsEnabled: options.channelsEnabled } : {}) }, scope),
  };
}

import type { FastifyInstance } from "fastify";
import { createEngineClient } from "viper-engine";
import type { SecretBox } from "../../auth/crypto.js";
import type { AuthStore } from "../../auth/store.js";
import { TelegramApi } from "./api.js";
import { TelegramConnections } from "./connections.js";
import { registerTelegramRoutes } from "./routes.js";
import { BotSupervisor } from "./supervisor.js";
import { parseAutoContinue } from "../continue.js";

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
}) {
  const env = options.env ?? process.env;
  const connections = new TelegramConnections(options.store, options.box);
  const supervisor = new BotSupervisor({
    connections,
    apiFor: token => new TelegramApi(token),
    clientFor: viperToken => createEngineClient({ baseUrl: options.coreUrl, getToken: async () => viperToken }),
    maxAutoContinue: parseAutoContinue(env.VIPER_TELEGRAM_AUTO_CONTINUE),
  });
  return {
    connections, supervisor,
    register: (app: FastifyInstance) => registerTelegramRoutes(app, { store: options.store, connections, supervisor,
      adminFor: token => new TelegramApi(token), ...(options.channelsEnabled ? { channelsEnabled: options.channelsEnabled } : {}) }),
  };
}

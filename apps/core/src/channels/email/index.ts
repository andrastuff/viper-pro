import type { FastifyInstance } from "fastify";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import type { SecretBox } from "../../auth/crypto.js";
import type { AuthStore } from "../../auth/store.js";
import { EmailStore } from "./store.js";
import { registerEmailRoutes } from "./routes.js";
import { registerEmailTools } from "./mcp.js";

export function createEmailChannel(options: {
  readonly store: AuthStore;
  readonly box: SecretBox;
  readonly env?: NodeJS.ProcessEnv;
}) {
  const emails = new EmailStore(options.store, options.box, options.env);
  return {
    emails,
    register: (app: FastifyInstance) => registerEmailRoutes(app, { accounts: options.store, emails }),
    registerMcp: (server: McpServer, scope?: TrustedScope) => registerEmailTools(server, { accounts: options.store, emails }, scope),
  };
}

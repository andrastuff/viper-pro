import type { FastifyInstance } from "fastify";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { TrustedScope } from "viper-engine";
import type { SecretBox } from "../../auth/crypto.js";
import type { AuthStore } from "../../auth/store.js";
import { ElevenLabsStore } from "./store.js";
import { registerElevenLabsRoutes } from "./routes.js";
import { registerElevenLabsTools } from "./mcp.js";

export function createElevenLabsChannel(options: {
  readonly store: AuthStore;
  readonly box: SecretBox;
  readonly env?: NodeJS.ProcessEnv;
}) {
  const elevenlabs = new ElevenLabsStore(options.store, options.box, options.env);
  return {
    elevenlabs,
    register: (app: FastifyInstance) => registerElevenLabsRoutes(app, { accounts: options.store, elevenlabs }),
    registerMcp: (server: McpServer, scope?: TrustedScope, opts?: { workspaceRoot?: string }) =>
      registerElevenLabsTools(server, { accounts: options.store, elevenlabs }, scope, opts),
  };
}
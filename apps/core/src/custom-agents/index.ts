import type { FastifyInstance } from "fastify";
import { allProfiles } from "../agents/all-profiles.js";
import type { AuthStore } from "../auth/store.js";
import { TelegramApi } from "../channels/telegram/api.js";
import { createTelegramClient } from "../channels/telegram/core-client.js";
import type { createTelegramChannel } from "../channels/telegram/index.js";
import { forgetModelChoice } from "../models/user-selection.js";
import type { OsMcpHttpServer } from "../server/os-mcp-server.js";
import { AgentChat } from "./chat.js";
import type { AgentRegistry } from "./registry.js";
import { registerCustomAgentRoutes } from "./routes.js";
import { accountScope } from "./runtime.js";
import { AgentService } from "./service.js";

/** Settings → Agents: connects storage, the bot supervisor and the tool list of this installation. */
export function registerCustomAgents(app: FastifyInstance, deps: { readonly accounts: AuthStore; readonly registry: AgentRegistry;
  readonly telegram: Pick<ReturnType<typeof createTelegramChannel>, "connections" | "supervisor">; readonly os: Pick<OsMcpHttpServer, "toolCatalog">; readonly port: number;
  readonly refreshTools: (actorId: string) => Promise<unknown> }) {
  const { accounts, registry, telegram } = deps;
  const service = new AgentService({ store: accounts, registry, connections: telegram.connections, supervisor: telegram.supervisor,
    adminFor: token => new TelegramApi(token), subAgents: () => allProfiles(), refreshTools: deps.refreshTools, resetModel: actorId => forgetModelChoice(accounts, accountScope(actorId)),
    tools: async () => { const owner = await accounts.owner(); return owner ? deps.os.toolCatalog(accountScope(owner.actorId)) : []; } });
  registerCustomAgentRoutes(app, { store: accounts, service, chat: new AgentChat(accounts, token => createTelegramClient(`http://127.0.0.1:${deps.port}`, token)) });
}

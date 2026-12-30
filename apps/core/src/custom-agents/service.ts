import type { AuthStore } from "../auth/store.js";
import type { TelegramAdminPort } from "../channels/telegram/api.js";
import type { TelegramConnections } from "../channels/telegram/connections.js";
import type { BotSupervisor } from "../channels/telegram/supervisor.js";
import { status } from "../channels/telegram/routes.js";
import { newAgentActorId, proposesMemories, type AgentDefinition, type AgentInput } from "./definition.js";
import type { AgentRegistry } from "./registry.js";
import { agentTemplates } from "./templates.js";
import { usesInbox, type AgentTool } from "./tools.js";

export class AgentError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); this.name = "AgentError"; }
}

export interface AgentServiceDeps {
  readonly store: Pick<AuthStore, "createServiceAccount" | "disableServiceAccount" | "setDisplayName">;
  readonly registry: AgentRegistry;
  readonly connections: TelegramConnections;
  readonly supervisor: BotSupervisor;
  readonly adminFor: (botToken: string) => TelegramAdminPort;
  readonly tools: () => Promise<readonly AgentTool[]>;
  readonly subAgents: () => readonly { readonly name: string; readonly description: string }[];
  /** Forgets a model picked in the agent's bot, so a newly chosen tier takes effect. */
  readonly resetModel: (actorId: string) => Promise<unknown>;
  /** Reconnects the agent to the tool server: a pooled connection keeps the catalogue it first saw. */
  readonly refreshTools: (actorId: string) => Promise<unknown>;
}

export class AgentService {
  constructor(private readonly deps: AgentServiceDeps) {}

  find(actorId: string): AgentDefinition {
    const agent = this.deps.registry.get(actorId);
    if (!agent) throw new AgentError(404, "AGENT_NOT_FOUND", "Agen tidak ditemukan.");
    return agent;
  }

  async view(agent: AgentDefinition) {
    const { actorId, accountId, ...rest } = agent;
    return { id: actorId, ...rest, telegram: await status(this.deps, accountId) };
  }
  async list() { return Promise.all(this.deps.registry.list().map(agent => this.view(agent))); }
  async options() {
    const tools = await this.deps.tools();
    return { tools, templates: agentTemplates(tools), subAgents: this.deps.subAgents().map(({ name, description }) => ({ name, description })) };
  }

  async create(input: AgentInput) {
    await this.check(input);
    const actorId = newAgentActorId();
    const account = await this.deps.store.createServiceAccount({ username: actorId.slice(0, 32).replace(/-+$/, ""), displayName: input.name, actorId });
    const agent: AgentDefinition = { ...input, actorId, accountId: account.id, createdAt: new Date().toISOString() };
    try { await this.deps.registry.save(agent); }
    catch (error) { await this.deps.store.disableServiceAccount(account.id); throw error; }
    return this.view(agent);
  }

  async update(id: string, input: AgentInput) {
    const previous = this.find(id);
    await this.check(input);
    const agent = { ...previous, ...input };
    await this.deps.registry.save(agent);
    if (previous.name !== agent.name) await this.deps.store.setDisplayName(agent.accountId, agent.name);
    if (previous.tier !== agent.tier) await this.deps.resetModel(id);
    if (previous.tools.join() !== agent.tools.join()) await this.deps.refreshTools(id);
    // These are read when the bot starts.
    if (previous.openGroups !== agent.openGroups || usesInbox(previous) !== usesInbox(agent) || proposesMemories(previous) !== proposesMemories(agent)) await this.deps.supervisor.start(agent.accountId);
    return this.view(agent);
  }

  /** Stops the bot, then removes tools and access. Stored chats and files stay on the server. */
  async remove(id: string): Promise<void> {
    const { accountId } = this.find(id);
    await this.deps.supervisor.stop(accountId);
    await this.deps.connections.disconnect(accountId);
    await this.deps.store.disableServiceAccount(accountId);
    await this.deps.registry.remove(id);
  }

  async connect(id: string, botToken: string) {
    const agent = this.find(id), admin = this.deps.adminFor(botToken), me = await admin.me();
    await admin.deleteWebhook(); // polling cannot run while a webhook is set
    await this.deps.connections.connect(agent.accountId, botToken, { id: me.id, username: me.username });
    await this.deps.supervisor.start(agent.accountId);
    return this.view(agent);
  }
  pair(id: string) { return this.deps.connections.pairingCode(this.find(id).accountId); }

  /** People besides the controller. Needs a paired controller first: otherwise the first listed person would become it. */
  async allow(id: string, userIds: readonly number[]) {
    const agent = this.find(id), connection = await this.deps.connections.get(agent.accountId);
    if (!connection?.chat) throw new AgentError(400, "TELEGRAM_NOT_PAIRED", "Buka bot dan tekan Start dulu, baru tambahkan pengguna lain.");
    const others = userIds.filter(user => user !== connection.chat!.id);
    await this.deps.connections.setAllowedUsers(agent.accountId, others.length ? [connection.chat.id, ...others] : []);
    await this.deps.supervisor.start(agent.accountId);
    return this.view(agent);
  }

  async disconnect(id: string) {
    const agent = this.find(id);
    await this.deps.supervisor.stop(agent.accountId);
    await this.deps.connections.disconnect(agent.accountId);
    return this.view(agent);
  }

  private async check(input: AgentInput): Promise<void> {
    const tools = new Set((await this.deps.tools()).map(tool => tool.name)), profiles = new Set(this.deps.subAgents().map(item => item.name));
    const unknown = [...input.tools.filter(name => !tools.has(name)), ...input.subAgents.filter(name => !profiles.has(name))];
    if (unknown.length) throw new AgentError(400, "UNKNOWN_CHOICE", `Tidak tersedia di server ini: ${unknown.slice(0, 5).join(", ")}`);
  }
}

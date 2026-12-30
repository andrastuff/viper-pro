import { randomUUID } from "node:crypto";
import type { EngineClientPort } from "viper-engine";
import type { AuthStore } from "../auth/store.js";
import type { AgentDefinition } from "./definition.js";
import { AgentError } from "./service.js";

type Client = Pick<EngineClientPort, "createConversation" | "startRun" | "run" | "submitInput" | "decideApproval" | "cancel">;
const LABEL = "Chat uji agen (otomatis)";

/** Lets the owner talk to an agent from Settings. Runs belong to the agent's account, with its tools and nothing else. */
export class AgentChat {
  private readonly clients = new Map<string, Promise<Client>>();
  constructor(private readonly store: Pick<AuthStore, "issue" | "apiTokens" | "revokeApiToken">, private readonly clientFor: (token: string) => Client) {}

  async send(agent: AgentDefinition, text: string, conversationId?: string) {
    const client = await this.client(agent);
    const conversation = conversationId ?? (await client.createConversation({ title: `Uji · ${text.replace(/\s+/g, " ").slice(0, 60)}` })).conversationId;
    const { runId } = await client.startRun(conversation, { input: { content: [{ type: "text", text }] } }, randomUUID());
    return { conversationId: conversation, runId };
  }

  async run(agent: AgentDefinition, runId: string) {
    const run = await (await this.client(agent)).run(runId);
    const answer = run.finalMessage?.content.flatMap(block => block.type === "text" ? [block.text] : []).join("\n");
    return { status: run.status, answer: answer ?? null, question: run.inputQuestion ?? null, approvals: (run.pendingApprovals ?? [])
      .filter(item => item.status === "pending").map(item => ({ id: item.approvalId, tool: item.proposal.tool.name, arguments: JSON.stringify(item.arguments).slice(0, 2000) })) };
  }

  async decide(agent: AgentDefinition, runId: string, approvalId: string, decision: "accept" | "reject") {
    const client = await this.client(agent);
    const approval = (await client.run(runId)).pendingApprovals?.find(item => item.approvalId === approvalId && item.status === "pending");
    if (!approval) throw new AgentError(409, "APPROVAL_CLOSED", "Persetujuan ini sudah tidak berlaku.");
    await client.decideApproval(approvalId, { expectedRevision: approval.revision, proposal: approval.proposal, decision });
  }
  /** The reply to a question the agent asked during a run. */
  async answer(agent: AgentDefinition, runId: string, text: string) {
    const client = await this.client(agent), run = await client.run(runId);
    if (run.status !== "waiting_for_input") throw new AgentError(409, "QUESTION_CLOSED", "Pertanyaan ini sudah tidak menunggu jawaban.");
    const next = await client.submitInput(runId, { inputId: randomUUID(), expectedRevision: run.revision, input: { content: [{ type: "text", text }] } });
    return { runId: next.runId };
  }
  async cancel(agent: AgentDefinition, runId: string) { await (await this.client(agent)).cancel(runId); }

  /** One token per process; the one of an earlier process is revoked, since only its hash was kept. */
  private client({ accountId }: AgentDefinition): Promise<Client> {
    const known = this.clients.get(accountId);
    if (known) return known;
    const created = (async () => {
      for (const token of await this.store.apiTokens(accountId)) if (token.label === LABEL) await this.store.revokeApiToken(accountId, token.id);
      return this.clientFor((await this.store.issue(accountId, "api", LABEL)).token);
    })();
    this.clients.set(accountId, created);
    created.catch(() => this.clients.delete(accountId));
    return created;
  }
}

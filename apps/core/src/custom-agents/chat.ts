import { randomUUID } from "node:crypto";
import type { AuthStore } from "../auth/store.js";
import { publishedLinks, type ArtifactRun } from "../channels/telegram/documents.js";
import type { TelegramEngineClient } from "../channels/telegram/gateway.js";
import type { AgentDefinition } from "./definition.js";
import { suggestedMemories } from "../channels/telegram/memory-offer.js";
import { WEB_CHAT_TITLE } from "./reach.js";
import { AgentError } from "./service.js";

type Client = TelegramEngineClient;
const ENDED = new Set(["completed", "partial", "failed", "cancelled"]);
const LABEL = "Chat uji agen (otomatis)";

async function filesOf(client: Client, run: ArtifactRun) {
  const links = await publishedLinks(client, run, AbortSignal.timeout(12_000)).catch(() => new Map<string, string>());
  return [...links.values()].map(link => ({ name: decodeURIComponent(link.split("/").at(-1)!), link }));
}

/** Lets the owner talk to an agent from Settings. Runs belong to the agent's account, with its tools and nothing else. */
export class AgentChat {
  private readonly clients = new Map<string, Promise<Client>>();
  constructor(private readonly store: Pick<AuthStore, "issue" | "apiTokens" | "revokeApiToken">, private readonly clientFor: (token: string) => Client) {}

  async send(agent: AgentDefinition, text: string, conversationId?: string) {
    const client = await this.client(agent);
    const conversation = conversationId ?? (await client.createConversation({ title: `${WEB_CHAT_TITLE}${text.replace(/\s+/g, " ").slice(0, 60)}` })).conversationId;
    const { runId } = await client.startRun(conversation, { input: { content: [{ type: "text", text }] } }, randomUUID());
    return { conversationId: conversation, runId };
  }

  async run(agent: AgentDefinition, runId: string) {
    const client = await this.client(agent), run = await client.run(runId);
    const answer = run.finalMessage?.content.flatMap(block => block.type === "text" ? [block.text] : []).join("\n");
    return { status: run.status, answer: answer ?? null, question: run.inputQuestion ?? null, files: ENDED.has(run.status) ? await filesOf(client, run) : [],
      memories: ENDED.has(run.status) ? await suggestedMemories(client, run, AbortSignal.timeout(12_000)).catch(() => []) : [], approvals: (run.pendingApprovals ?? [])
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
  /** A file the agent made. It belongs to the agent's account, so the owner's own sign-in cannot fetch it directly. */
  async file(agent: AgentDefinition, link: string) {
    const file = await (await this.client(agent)).downloadArtifact?.(link, AbortSignal.timeout(30_000));
    if (!file) throw new AgentError(404, "FILE_UNAVAILABLE", "File tidak tersedia atau tautannya sudah kedaluwarsa.");
    return file;
  }
  /** The agent's own memory, which works in all its chats. */
  async memories(agent: AgentDefinition) { return (await this.memory(agent)).list(AbortSignal.timeout(10_000)); }
  async remember(agent: AgentDefinition, text: string) { return (await this.memory(agent)).save(text, randomUUID(), AbortSignal.timeout(10_000)); }
  async forget(agent: AgentDefinition, noteId: string) {
    const memory = await this.memory(agent), note = (await memory.list(AbortSignal.timeout(10_000))).find(item => item.noteId === noteId);
    if (!note) throw new AgentError(404, "MEMORY_NOT_FOUND", "Memori tidak ditemukan.");
    await memory.remove(noteId, note.revision, randomUUID(), AbortSignal.timeout(10_000));
  }
  private async memory(agent: AgentDefinition) {
    const { memory } = await this.client(agent);
    if (!memory) throw new AgentError(409, "MEMORY_OFF", "Memori tidak aktif di server ini.");
    return memory;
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

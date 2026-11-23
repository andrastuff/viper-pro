import { pickScenario, type MockScenario, type MockScript } from "./mock-scenarios";
import { ChatStore } from "./store";
import {
  BUSY_STATUSES, EMPTY_CHAT, type ApprovalDecision, type ChatDriver, type ChatState, type ConversationSummary,
} from "./types";

export interface MockOptions {
  /** Delay between streamed chunks and tool steps; 0 in tests. */
  readonly delayMs?: number;
  /** Whether to persist conversations across browser page reloads (default: true in browser when delayMs > 0). */
  readonly persist?: boolean;
}

const STORAGE_KEY = "viper_mock_conversations_v1";

const wait = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) return reject(signal.reason);
  const timer = setTimeout(resolve, ms);
  signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

let sequence = 0;
const nextId = (prefix: string) => `${prefix}-${++sequence}`;

function loadSavedConversations(): Map<string, { title: string; updatedAt: number; state: ChatState }> {
  const map = new Map<string, { title: string; updatedAt: number; state: ChatState }>();
  if (typeof window === "undefined" || !window.localStorage) return map;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return map;
    const list = JSON.parse(raw) as Array<[string, { title: string; updatedAt: number; state: ChatState }]>;
    for (const [id, value] of list) {
      map.set(id, value);
    }
  } catch {
    // Ignore corrupted local storage
  }
  return map;
}

function persistSavedConversations(map: Map<string, { title: string; updatedAt: number; state: ChatState }>): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    const entries = [...map.entries()];
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Ignore storage quota errors
  }
}

/** Scripted driver: same contract as the HTTP driver, no network. See mock-scenarios.ts for triggers. */
export class MockChatDriver extends ChatStore implements ChatDriver {
  private readonly delayMs: number;
  private readonly persist: boolean;
  private abort: AbortController | null = null;
  private pending: MockScenario | null = null;
  private readonly saved: Map<string, { title: string; updatedAt: number; state: ChatState }>;

  constructor(options: MockOptions = {}) {
    super();
    this.delayMs = options.delayMs ?? 25;
    this.persist = options.persist ?? (typeof window !== "undefined" && this.delayMs > 0);
    this.saved = this.persist ? loadSavedConversations() : new Map();
  }

  async retry(): Promise<void> {
    const text = this.takeLastUserMessage();
    if (text === null) return;
    const current = this.getState().messages;
    const lastUserIdx = current.map((m) => m.role).lastIndexOf("user");
    if (lastUserIdx >= 0) this.set({ messages: current.slice(0, lastUserIdx) });
    await this.send(text);
  }

  async send(text: string): Promise<void> {
    if (BUSY_STATUSES.includes(this.getState().status) || text.trim() === "") return;
    const conversationId = this.getState().conversationId ?? nextId("mock-conv");
    this.set({ conversationId, error: null, status: "running" });
    this.appendUser(text);
    const scenario = pickScenario(text);
    if (scenario.kind === "error") return this.set({ status: "failed", error: scenario.error });
    if (scenario.kind === "answer") return this.play(scenario.script, text);
    this.pending = scenario;
    if (scenario.kind === "input") return this.set({ status: "waiting_for_input", input: { question: scenario.question } });
    await this.play(scenario.lead, text, false);
    this.set({ status: "waiting_for_approval", approval: { ...scenario.approval, approvalId: nextId("approval") } });
  }

  /** Mock has no steering: messages typed while busy wait in the queue and go out after a completed run. */
  async steer(text: string): Promise<void> {
    const value = text.trim();
    if (value === "") return;
    if (this.getState().status === "waiting_for_input") return this.answerInput(value);
    if (!BUSY_STATUSES.includes(this.getState().status)) return this.send(value);
    this.set({ canSteer: false, queued: [...(this.getState().queued ?? []), { id: nextId("queued"), text: value }] });
  }

  removeQueued(id: string): void {
    this.set({ queued: (this.getState().queued ?? []).filter((item) => item.id !== id) });
  }

  async decideApproval(decision: ApprovalDecision): Promise<void> {
    const scenario = this.pending;
    if (scenario?.kind !== "approval" || this.getState().status !== "waiting_for_approval") return;
    this.pending = null;
    this.set({ approval: null, status: "running" });
    await this.play(decision === "accept" ? scenario.onAccept : scenario.onReject);
  }

  async answerInput(text: string): Promise<void> {
    const scenario = this.pending;
    if (scenario?.kind !== "input" || this.getState().status !== "waiting_for_input") return;
    this.pending = null;
    this.set({ input: null, status: "running" });
    this.appendUser(text);
    await this.play(scenario.then);
  }

  async stop(): Promise<void> {
    this.abort?.abort(new DOMException("Stopped", "AbortError"));
  }

  async open(conversationId: string): Promise<void> {
    const saved = this.saved.get(conversationId);
    this.pending = null;
    this.replace(saved ? saved.state : { ...EMPTY_CHAT, error: { kind: "not_found", message: "Percakapan tidak ditemukan." } });
  }

  reset(): void {
    this.pending = null;
    this.replace(EMPTY_CHAT);
  }

  async listConversations(): Promise<readonly ConversationSummary[]> {
    return [...this.saved.entries()]
      .map(([id, value]) => ({ id, title: value.title, updatedAt: value.updatedAt }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async renameConversation(conversationId: string, title: string): Promise<void> {
    const saved = this.saved.get(conversationId);
    if (!saved || title.trim() === "") return;
    this.saved.set(conversationId, { ...saved, title: title.trim().slice(0, 200) });
    if (this.persist) persistSavedConversations(this.saved);
  }

  async deleteConversation(conversationId: string): Promise<void> {
    this.saved.delete(conversationId);
    if (this.persist) persistSavedConversations(this.saved);
    if (this.getState().conversationId === conversationId) {
      this.reset();
    }
  }

  async clearAllConversations(): Promise<void> {
    this.saved.clear();
    if (this.persist) persistSavedConversations(this.saved);
    this.reset();
  }

  private sendQueued(): void {
    const queued = this.getState().queued ?? [];
    if (queued.length === 0) return;
    this.set({ queued: [] });
    setTimeout(() => void this.send(queued.map((item) => item.text).join("\n\n")), 0);
  }

  private appendUser(text: string): void {
    this.appendMessage({ id: nextId("msg"), role: "user", text, streaming: false, tools: [], createdAt: Date.now() });
  }

  /** Tool steps, then the answer streamed word by word; `finish` ends the run as completed. */
  private async play(script: MockScript, title?: string, finish = true): Promise<void> {
    const id = nextId("msg");
    const tools = script.tools.map((tool) => ({ ...tool, status: "running" as const }));
    this.appendMessage({ id, role: "assistant", text: "", streaming: true, tools, createdAt: Date.now() });
    this.abort = new AbortController();
    try {
      await this.stream(id, script);
      this.updateMessage(id, (m) => ({ ...m, streaming: false }));
      if (finish) this.set({ status: "completed" });
      this.remember(title);
      if (finish) this.sendQueued();
    } catch {
      this.updateMessage(id, (m) => ({ ...m, streaming: false, tools: m.tools.map((t) => ({ ...t, status: "unknown" })) }));
      this.set({ status: "cancelled" });
    } finally {
      this.abort = null;
    }
  }

  private async stream(id: string, script: MockScript): Promise<void> {
    const signal = this.abort!.signal;
    if (script.tools.length > 0) {
      await wait(this.delayMs * 8, signal);
      this.updateMessage(id, (m) => ({ ...m, tools: m.tools.map((t) => ({ ...t, status: script.toolOutcome ?? "succeeded" })) }));
    }
    const envStream = typeof process !== "undefined" ? process.env.NEXT_PUBLIC_STREAM_RESPONSE !== "false" : true;
    if (!envStream || this.delayMs === 0) {
      this.updateMessage(id, (m) => ({ ...m, text: script.answer }));
      return;
    }
    for (const word of script.answer.split(/(?<=\s)/)) {
      await wait(this.delayMs, signal);
      this.updateMessage(id, (m) => ({ ...m, text: m.text + word }));
    }
  }

  private remember(title?: string): void {
    const state = this.getState();
    if (state.conversationId === null) return;
    const previous = this.saved.get(state.conversationId);
    this.saved.set(state.conversationId, { title: previous?.title ?? (title ?? "Percakapan").slice(0, 60), updatedAt: Date.now(), state });
    if (this.persist) persistSavedConversations(this.saved);
  }
}

import { isViperApiError, type ViperClient } from "@/lib/viper/client";
import type { ConversationSnapshot, PublicMessage } from "@/lib/viper/types";
import { messagesFromHistory } from "./http-mapping";
import type { ChatMessage } from "./types";

export class ConversationWindow {
  private messages: readonly PublicMessage[] = [];
  private revision: number | undefined;
  private historyCursor: string | undefined;
  private olderCursor: string | undefined;
  private activeRunId: string | undefined;
  private loadingOlder = false;
  private unsupported = false;

  constructor(private readonly api: ViperClient) {}

  get hasOlder(): boolean { return this.olderCursor !== undefined; }

  async recent(id: string, signal?: AbortSignal): Promise<ConversationSnapshot | undefined> {
    if (this.unsupported || typeof this.api.conversationHistory !== "function") return undefined;
    try {
      const snapshot = signal ? await this.api.conversationHistory(id, { mode: "recent" }, signal)
        : await this.api.conversationHistory(id, { mode: "recent" });
      signal?.throwIfAborted();
      this.olderCursor = snapshot.olderCursor;
      this.advance(snapshot);
      return snapshot;
    } catch (error) {
      if (!isViperApiError(error) || error.status !== 400 || error.code !== "INVALID_REQUEST") throw error;
      this.unsupported = true;
      return undefined;
    }
  }

  async changes(id: string, stillOpen: () => boolean, signal?: AbortSignal) {
    const cursor = this.historyCursor;
    if (!cursor) return this.recent(id, signal);
    const history = (query: Parameters<ViperClient["conversationHistory"]>[1]) => signal
      ? this.api.conversationHistory(id, query, signal) : this.api.conversationHistory(id, query);
    const status = await history({ mode: "status" });
    if (!stillOpen() || (status.revision === this.revision && status.activeRun?.id === this.activeRunId)) return null;
    const page = await history({ mode: "after", cursor });
    if (!stillOpen() || this.historyCursor !== cursor) return null;
    this.advance(page);
    return { ...page, messages: this.messages };
  }

  async status(id: string): Promise<ConversationSnapshot> {
    if (!this.unsupported && typeof this.api.conversationHistory === "function") {
      try {
        return await this.api.conversationHistory(id, { mode: "status" });
      } catch (error) {
        if (!isViperApiError(error) || error.status !== 400 || error.code !== "INVALID_REQUEST") throw error;
        this.unsupported = true;
      }
    }
    return this.api.conversation(id);
  }

  async older(
    id: string, current: () => readonly ChatMessage[] | undefined,
    apply: (messages: readonly ChatMessage[]) => void,
  ): Promise<boolean> {
    const cursor = this.olderCursor;
    if (!cursor || this.loadingOlder) return false;
    this.loadingOlder = true;
    try {
      const page = await this.api.conversationHistory(id, { mode: "before", cursor });
      const visible = current();
      if (!visible || this.olderCursor !== cursor) return false;
      // A raw page can start partway through an assistant turn. Rebuild the boundary turn
      // from both pages while keeping newer live messages and their timers intact.
      const anchor = this.messages.findIndex(message => message.role === "user");
      const boundary = this.messages.slice(0, anchor < 0 ? this.messages.length : anchor);
      const previous = messagesFromHistory(boundary)[0];
      const prefix = messagesFromHistory([...page.messages, ...boundary]);
      this.messages = [...page.messages, ...this.messages];
      this.olderCursor = page.olderCursor;
      apply([...prefix, ...visible.slice(previous && visible[0]?.id === previous.id ? 1 : 0)]);
      return true;
    } finally {
      this.loadingOlder = false;
    }
  }

  private advance(page: ConversationSnapshot): void {
    this.messages = [...this.messages, ...page.messages];
    this.historyCursor = page.historyCursor;
    this.revision = page.nextCursor ? undefined : page.revision;
    this.activeRunId = page.activeRun?.id;
  }
}

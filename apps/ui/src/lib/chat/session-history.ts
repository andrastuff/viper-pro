import { isViperApiError, type ViperClient } from "@/lib/viper/client";
import { refreshHistory } from "./history-events";
import { deleteAllOnHost, deleteOnHost, listOnHost, morePagesOnHost } from "./history-actions";
import { chatError } from "./http-mapping";
import type { ChatError, ConversationSummary } from "./types";

/**
 * History side of the HTTP driver: list/delete/rename on the host, a generated title after a new
 * conversation's first answer, and this session's list as the fallback for hosts without the list API.
 */
export class SessionHistory {
  private readonly session = new Map<string, ConversationSummary>();
  private untitled: string | null = null;
  private next: string | undefined;
  private waiting: ReadonlySet<string> | undefined;

  constructor(private readonly api: ViperClient) {}
  settled(id: string | null, status: string) {
    if (!id) return;
    this.remember(id);
    if (status === "completed" || status === "partial") this.titleAfterFirstAnswer(id);
  }

  /** First page of the history; remembers where the next page starts. */
  async list(): Promise<readonly ConversationSummary[]> {
    const page = await listOnHost(this.api, () => [...this.session.values()]);
    this.next = page.nextCursor;
    this.waiting = page.waiting;
    return page.items;
  }

  /** The next page of the history, or null when everything is loaded. */
  async more(): Promise<readonly ConversationSummary[] | null> {
    const cursor = this.next;
    if (!cursor) return null;
    const page = await morePagesOnHost(this.api, cursor, this.waiting);
    if (this.next === cursor) this.next = page.nextCursor;
    return page.items;
  }

  /** Records a conversation; `created` marks one this session started (it gets a generated title). */
  remember(id: string, title?: string, updatedAt = Date.now(), created = false): void {
    const previous = this.session.get(id);
    this.session.set(id, { id, title: previous?.title ?? (title ?? "Percakapan").slice(0, 60), updatedAt });
    if (created) this.untitled = id;
  }

  /** After the first answer of a new conversation: a short title from the host (best effort, silent on failure). */
  titleAfterFirstAnswer(id: string): void {
    if (this.untitled !== id) return;
    this.untitled = null;
    void Promise.resolve().then(() => this.api.titleConversation(id)).then(() => refreshHistory(), () => undefined);
  }

  async rename(id: string, title: string): Promise<ChatError | null> {
    const value = title.trim().slice(0, 200);
    if (value === "") return null;
    try {
      await this.api.titleConversation(id, value);
      const previous = this.session.get(id);
      if (previous) this.session.set(id, { ...previous, title: value });
      refreshHistory();
      return null;
    } catch (error) {
      if (isViperApiError(error) && error.status === 401) throw error;
      return { ...chatError(error), retryable: false };
    }
  }

  async delete(id: string): Promise<ChatError | null> {
    const error = await deleteOnHost(this.api, id);
    if (!error) { this.session.delete(id); refreshHistory(); }
    return error;
  }

  async deleteAll(): Promise<{ deleted: string[]; error: ChatError | null }> {
    const result = await deleteAllOnHost(this.api);
    for (const id of result.deleted) this.session.delete(id);
    refreshHistory();
    return result;
  }
}

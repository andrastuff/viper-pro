import { isViperApiError, type ViperClient } from "@/lib/viper/client";
import type { QueuedInput } from "./types";

const PREFIX = "viper:queue:";
const MAX_ITEMS = 10;
const MAX_TEXT = 4000;

/** The host has no steering endpoint (older engine): queue instead of retrying on every message. */
export function steerUnsupported(error: unknown): boolean {
  return isViperApiError(error) && (error.status === 404 || error.status === 405 || error.status === 501);
}

/** Sends a mid-run message; the accepted item carries the engine message id the run will read. */
export async function steerRun(api: ViperClient, runId: string, inputId: string, text: string):
  Promise<{ readonly ok: true; readonly item: QueuedInput } | { readonly ok: false; readonly unsupported: boolean }> {
  try {
    const accepted = await api.steer(runId, inputId, text);
    return { ok: true, item: { id: accepted.messageId, text } };
  } catch (error) {
    return { ok: false, unsupported: steerUnsupported(error) };
  }
}

/**
 * Messages typed while a run is busy and the host cannot take them yet. Kept per conversation in
 * sessionStorage, so a reload in the middle of a run neither loses nor duplicates them.
 */
export class InputQueue {
  private conversationId: string | null = null;
  private items: QueuedInput[] = [];

  constructor(private readonly newId: () => string) {}

  /** Switches to a conversation and returns its saved queue. */
  load(conversationId: string | null): readonly QueuedInput[] {
    this.conversationId = conversationId;
    this.items = conversationId ? read(conversationId) : [];
    return this.items;
  }

  /** The queue of a new conversation follows it once the host gave it an id. */
  adopt(conversationId: string): void {
    if (this.conversationId === conversationId) return;
    this.conversationId = conversationId;
    this.save();
  }

  get list(): readonly QueuedInput[] {
    return this.items;
  }

  add(text: string): readonly QueuedInput[] {
    if (this.items.length >= MAX_ITEMS) return this.items;
    this.items = [...this.items, { id: `queued-${this.newId()}`, text: text.slice(0, MAX_TEXT) }];
    this.save();
    return this.items;
  }

  remove(id: string): readonly QueuedInput[] {
    this.items = this.items.filter((item) => item.id !== id);
    this.save();
    return this.items;
  }

  /** Steering the run never read goes back in the queue; read ones (already in `thread`) are dropped. */
  requeue(steering: readonly QueuedInput[], thread: readonly { readonly id: string }[]): readonly QueuedInput[] {
    for (const item of steering) if (!thread.some((message) => message.id === item.id)) this.add(item.text);
    return this.items;
  }

  /** Empties the queue; returns the messages joined as one follow-up, or null when empty. */
  take(): string | null {
    if (this.items.length === 0) return null;
    const text = this.items.map((item) => item.text).join("\n\n");
    this.items = [];
    this.save();
    return text;
  }

  private save(): void {
    if (this.conversationId === null) return;
    try {
      const key = PREFIX + this.conversationId;
      if (this.items.length === 0) window.sessionStorage.removeItem(key);
      else window.sessionStorage.setItem(key, JSON.stringify(this.items));
    } catch { /* storage blocked: the queue still works for this page */ }
  }
}

function read(conversationId: string): QueuedInput[] {
  try {
    const raw = window.sessionStorage.getItem(PREFIX + conversationId);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is QueuedInput => typeof item?.id === "string" && typeof item?.text === "string").slice(0, MAX_ITEMS);
  } catch {
    return [];
  }
}

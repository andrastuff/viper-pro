import { EMPTY_CHAT, type ChatMessage, type ChatState } from "./types";

/** Minimal observable state shared by drivers (works with React useSyncExternalStore). */
export class ChatStore {
  private state: ChatState = EMPTY_CHAT;
  private readonly listeners = new Set<() => void>();

  getState = (): ChatState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  protected set(patch: Partial<ChatState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  protected replace(state: ChatState): void {
    this.state = state;
    for (const listener of [...this.listeners]) listener();
  }

  protected appendMessage(message: ChatMessage): void {
    this.set({ messages: [...this.state.messages, message] });
  }

  protected updateMessage(id: string, update: (message: ChatMessage) => ChatMessage): void {
    this.set({ messages: this.state.messages.map((message) => (message.id === id ? update(message) : message)) });
  }

  /** Returns the last user message text for retry without removing existing chat history. */
  protected takeLastUserMessage(): string | null {
    const messages = this.getState().messages;
    const index = messages.map((message) => message.role).lastIndexOf("user");
    if (index < 0) return null;
    this.set({ error: null });
    return messages[index]!.text;
  }
}

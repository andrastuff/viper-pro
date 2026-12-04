import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatProvider } from "@/lib/chat/use-chat";
import { ChatStore } from "@/lib/chat/store";
import { EMPTY_CHAT, type ChatDriver, type ChatMessage, type ChatState } from "@/lib/chat/types";
import { updatePrefs } from "@/lib/prefs";
import { Thread } from "./Thread";

class FakeDriver extends ChatStore implements ChatDriver {
  send = vi.fn(async () => undefined);
  retry = vi.fn(async () => undefined);
  decideApproval = vi.fn(async () => undefined);
  answerInput = vi.fn(async () => undefined);
  steer = vi.fn(async () => undefined);
  removeQueued = vi.fn();
  stop = vi.fn(async () => undefined);
  open = vi.fn(async () => undefined);
  loadOlderMessages = vi.fn<(beforeApply?: () => void) => Promise<boolean>>(async () => false);
  reset = vi.fn(() => this.replace(EMPTY_CHAT));
  listConversations = vi.fn(async () => []);
  renameConversation = vi.fn(async () => undefined);
  deleteConversation = vi.fn(async () => undefined);
  clearAllConversations = vi.fn(async () => undefined);
  setState(patch: Partial<ChatState>) { this.set(patch); }
}

const mount = (driver: FakeDriver, ui: React.ReactNode) =>
  render(<ChatProvider driver={driver} onAuthRequired={() => undefined}>{ui}</ChatProvider>);

const makeMessage = (index: number): ChatMessage => ({
  id: `msg-${index}`,
  role: index % 2 === 0 ? "user" : "assistant",
  text: `Message content ${index}`,
  streaming: false,
  tools: [],
  createdAt: 1000 + index * 100,
});

beforeEach(() => {
  localStorage.clear();
  updatePrefs({ theme: "system", locale: "id", effort: "medium", pinned: [] });
});
afterEach(cleanup);

describe("Thread pagination", () => {
  it("renders empty state when message list is empty", () => {
    const driver = new FakeDriver();
    driver.setState({ messages: [] });
    mount(driver, <Thread onSuggestion={() => undefined} />);

    expect(screen.queryByRole("button", { name: /Muat riwayat sebelumnya/ })).toBeNull();
    expect(screen.getByText(/Ada yang bisa dibantu/)).toBeTruthy();
  });

  it("renders all messages directly when count <= 20", () => {
    const driver = new FakeDriver();
    const messages = Array.from({ length: 10 }, (_, i) => makeMessage(i));
    driver.setState({ messages });

    mount(driver, <Thread onSuggestion={() => undefined} />);

    expect(screen.queryByRole("button", { name: /Muat riwayat sebelumnya/ })).toBeNull();
    expect(screen.getByText("Message content 0")).toBeTruthy();
    expect(screen.getByText("Message content 9")).toBeTruthy();
  });

  it("limits initial view to 20 messages and shows load previous button with remaining count", () => {
    const driver = new FakeDriver();
    const messages = Array.from({ length: 35 }, (_, i) => makeMessage(i));
    driver.setState({ messages });

    mount(driver, <Thread onSuggestion={() => undefined} />);

    // Oldest messages (0-14) should be hidden initially
    expect(screen.queryByText("Message content 0")).toBeNull();
    expect(screen.queryByText("Message content 14")).toBeNull();

    // Recent messages (15-34) must be visible
    expect(screen.getByText("Message content 15")).toBeTruthy();
    expect(screen.getByText("Message content 34")).toBeTruthy();

    // Button shows remaining count: 35 - 20 = 15
    const loadButton = screen.getByRole("button", { name: /Muat riwayat sebelumnya \(15 pesan\)/ });
    expect(loadButton).toBeTruthy();

    // Clicking load previous reveals earlier messages
    fireEvent.click(loadButton);

    expect(screen.getByText("Message content 0")).toBeTruthy();
    expect(screen.getByText("Message content 14")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Muat riwayat sebelumnya/ })).toBeNull();
    expect(screen.getByText("Awal percakapan tercapai")).toBeTruthy();
  });

  it("resets pagination when conversationId changes", () => {
    const driver = new FakeDriver();
    const messages = Array.from({ length: 30 }, (_, i) => makeMessage(i));
    driver.setState({ conversationId: "conv-1", messages });

    mount(driver, <Thread onSuggestion={() => undefined} />);

    const loadButton = screen.getByRole("button", { name: /Muat riwayat sebelumnya/ });
    fireEvent.click(loadButton);
    expect(screen.getByText("Message content 0")).toBeTruthy();

    // Switch conversation
    act(() => {
      driver.setState({
        conversationId: "conv-2",
        messages: Array.from({ length: 30 }, (_, i) => ({ ...makeMessage(i), id: `conv2-msg-${i}` })),
      });
    });

    // Should be re-paginated for the new conversation
    expect(screen.queryByText("Message content 0")).toBeNull();
    expect(screen.getByRole("button", { name: /Muat riwayat sebelumnya \(10 pesan\)/ })).toBeTruthy();
  });

  it("handles negative case: shrinking message array without crashes", () => {
    const driver = new FakeDriver();
    const messages = Array.from({ length: 40 }, (_, i) => makeMessage(i));
    driver.setState({ messages });

    mount(driver, <Thread onSuggestion={() => undefined} />);

    // Shrink messages down to 5 (e.g. pruned/cleared)
    act(() => {
      driver.setState({ messages: messages.slice(0, 5) });
    });

    expect(screen.queryByRole("button", { name: /Muat riwayat sebelumnya/ })).toBeNull();
    expect(screen.getByText("Message content 0")).toBeTruthy();
    expect(screen.getByText("Message content 4")).toBeTruthy();
    expect(screen.queryByText("Message content 5")).toBeNull();
  });

  it("anchors an older server page to the scroll position when it arrives", async () => {
    const driver = new FakeDriver();
    const pending = Promise.withResolvers<void>();
    const recent = [makeMessage(20), makeMessage(21)];
    driver.setState({ conversationId: "conv", messages: recent, hasOlderMessages: true });
    let height = 800;
    driver.loadOlderMessages.mockImplementationOnce(async beforeApply => {
      await pending.promise;
      beforeApply?.();
      height = 1100;
      driver.setState({ messages: [makeMessage(18), makeMessage(19), ...recent], hasOlderMessages: false });
      return true;
    });
    const { container } = mount(driver, <Thread onSuggestion={() => undefined} />);
    const scroller = container.querySelector<HTMLDivElement>(".thread-scroll")!;
    Object.defineProperty(scroller, "scrollHeight", { get: () => height });
    scroller.scrollTop = 20;
    fireEvent.click(screen.getByRole("button", { name: "Muat riwayat sebelumnya" }));
    scroller.scrollTop = 60;
    await act(async () => pending.resolve());
    expect(screen.getByText("Message content 18")).toBeTruthy();
    expect(scroller.scrollTop).toBe(360);
  });
});

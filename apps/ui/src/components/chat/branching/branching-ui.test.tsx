import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChatProvider } from "@/lib/chat/use-chat";
import { ChatStore } from "@/lib/chat/store";
import type { ChatDriver, ChatMessage, ChatState } from "@/lib/chat/types";
import { EMPTY_CHAT } from "@/lib/chat/types";
import { AssistantMessageMeta, UserMessageShell } from "./index";

class FakeDriver extends ChatStore implements ChatDriver {
  send = vi.fn(async () => undefined); steer = vi.fn(async () => undefined); removeQueued = vi.fn(); stop = vi.fn(async () => undefined);
  retry = vi.fn(async () => undefined); decideApproval = vi.fn(async () => undefined); answerInput = vi.fn(async () => undefined);
  open = vi.fn(async () => undefined); reset = vi.fn(() => this.replace(EMPTY_CHAT)); listConversations = vi.fn(async () => []);
  renameConversation = vi.fn(async () => undefined); deleteConversation = vi.fn(async () => undefined); clearAllConversations = vi.fn(async () => undefined);
  constructor(patch: Partial<ChatState>) { super(); this.set(patch); }
}
const message = (role: "user" | "assistant"): ChatMessage => ({ id: `${role}-1`, role, text: role === "user" ? "Halo" : "Jawaban", streaming: false, tools: [], createdAt: 0 });
const mount = (patch: Partial<ChatState>, ui: React.ReactNode) => render(<ChatProvider driver={new FakeDriver(patch)} onAuthRequired={() => undefined}>{ui}</ChatProvider>);

afterEach(() => cleanup());

describe("message meta per role", () => {
  it("assistant meta offers try again and branch; user meta offers edit and copy", () => {
    mount({ conversationId: "c1", status: "completed" }, <><AssistantMessageMeta message={message("assistant")} />
      <UserMessageShell message={message("user")}><p>Halo</p></UserMessageShell></>);
    fireEvent.click(screen.getByRole("button", { name: /Opsi jawaban|Answer options/ }));
    expect(screen.getByRole("menuitem", { name: /Coba lagi|Try again/ })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: /Buat cabang|Branch off/ })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: /Edit pesan|Edit message/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Opsi pesan|Message options/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Edit pesan|Edit message/ }));
    expect((screen.getByRole("textbox", { name: /Edit pesan|Edit message/ }) as HTMLTextAreaElement).value).toBe("Halo");
  });

  it("no branching while Viper works or before the conversation exists", () => {
    mount({ conversationId: "c1", status: "running" }, <AssistantMessageMeta message={message("assistant")} />);
    expect(screen.queryByRole("button", { name: /Opsi jawaban|Answer options/ })).toBeNull();
    cleanup();
    mount({ conversationId: null, status: "idle" }, <UserMessageShell message={message("user")}><p>Halo</p></UserMessageShell>);
    fireEvent.click(screen.getByRole("button", { name: /Opsi pesan|Message options/ }));
    expect(screen.queryByRole("menuitem", { name: /Edit pesan|Edit message/ })).toBeNull();
    expect(screen.getByRole("menuitem", { name: /Salin teks|Copy text/ })).toBeTruthy();
  });
});

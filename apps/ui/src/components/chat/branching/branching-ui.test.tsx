import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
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

describe("branch actions in flight and failures", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("one branch at a time: while a fork is in flight every bubble hides its branch menu", async () => {
    let release: (reason: Error) => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn(() => new Promise((_resolve, reject) => { release = reject; }))); // held until the end
    mount({ conversationId: "c1", status: "completed" }, <><AssistantMessageMeta message={message("assistant")} />
      <AssistantMessageMeta message={{ ...message("assistant"), id: "assistant-2" }} /></>);
    expect(screen.getAllByRole("button", { name: /Opsi jawaban|Answer options/ })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: /Opsi jawaban|Answer options/ })[0]!);
    fireEvent.click(screen.getByRole("menuitem", { name: /Buat cabang|Branch off/ }));
    await waitFor(() => expect(screen.queryAllByRole("button", { name: /Opsi jawaban|Answer options/ })).toHaveLength(0));
    release(new Error("done"));
    await waitFor(() => expect(screen.getAllByRole("button", { name: /Opsi jawaban|Answer options/ })).toHaveLength(2));
  });

  it("the editor shows only the typed text and stays open with the edit when the branch fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    const raw = "[KONTEKS LANJUTAN]\nRingkasan\n[/KONTEKS LANJUTAN]\n\nBuat laporan";
    mount({ conversationId: "c1", status: "completed" }, <UserMessageShell message={{ ...message("user"), text: raw }}><p>Buat laporan</p></UserMessageShell>);
    fireEvent.click(screen.getByRole("button", { name: /Opsi pesan|Message options/ }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Edit pesan|Edit message/ }));
    const editor = screen.getByRole("textbox", { name: /Edit pesan|Edit message/ }) as HTMLTextAreaElement;
    expect(editor.value).toBe("Buat laporan");
    fireEvent.change(editor, { target: { value: "Buat laporan mingguan" } });
    fireEvent.click(screen.getByRole("button", { name: /^Kirim$|^Send$/ }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/gagal|failed/i));
    expect((screen.getByRole("textbox", { name: /Edit pesan|Edit message/ }) as HTMLTextAreaElement).value).toBe("Buat laporan mingguan");
  });
});

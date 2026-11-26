import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatProvider } from "@/lib/chat/use-chat";
import { ChatStore } from "@/lib/chat/store";
import type { ChatDriver, ChatState, ConversationSummary, SendOptions } from "@/lib/chat/types";
import { EMPTY_CHAT } from "@/lib/chat/types";
import { updatePrefs } from "@/lib/prefs";
import { ApprovalCard } from "./ApprovalCard";
import { ChatErrorBanner } from "./ChatErrorBanner";
import { Composer, fillComposer } from "./Composer";
import { HistoryList } from "./HistoryList";
import { SettingsDialog } from "./SettingsDialog";
import { groupConversations } from "./use-conversations";

class FakeDriver extends ChatStore implements ChatDriver {
  renameConversation = vi.fn(async () => undefined);
  sent: { text: string; options?: SendOptions }[] = [];
  list: ConversationSummary[] = [];
  send = vi.fn(async (text: string, options?: SendOptions) => { this.sent.push({ text, options }); });
  retry = vi.fn(async () => undefined);
  decideApproval = vi.fn(async () => undefined);
  answerInput = vi.fn(async () => undefined);
  steer = vi.fn(async () => undefined);
  removeQueued = vi.fn();
  stop = vi.fn(async () => undefined);
  open = vi.fn(async () => undefined);
  reset = vi.fn(() => this.replace(EMPTY_CHAT));
  listConversations = vi.fn(async () => this.list);
  deleteConversation = vi.fn(async (id: string) => { this.list = this.list.filter((item) => item.id !== id); });
  clearAllConversations = vi.fn(async () => { this.list = []; });
  setState(patch: Partial<ChatState>) { this.set(patch); }
}

const mount = (driver: FakeDriver, ui: React.ReactNode) => render(<ChatProvider driver={driver} onAuthRequired={() => undefined}>{ui}</ChatProvider>);

beforeEach(() => { localStorage.clear(); updatePrefs({ theme: "system", locale: "id", effort: "medium", pinned: [] }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("Composer", () => {
  it("Enter sends with the chosen mode; Shift+Enter and IME composition do not", async () => {
    const driver = new FakeDriver();
    mount(driver, <Composer />);
    const box = screen.getByLabelText("Tanya Viper");
    fireEvent.change(box, { target: { value: "Siapa belum absen?" } });
    fireEvent.keyDown(box, { key: "Enter", shiftKey: true });
    fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    expect(driver.send).not.toHaveBeenCalled();
    act(() => updatePrefs({ effort: "high" }));
    fireEvent.keyDown(box, { key: "Enter" });
    expect(driver.sent).toEqual([{ text: "Siapa belum absen?", options: { effort: "high" } }]);
  });

  it("mode picker lists the three levels and remembers the choice", async () => {
    const driver = new FakeDriver();
    mount(driver, <Composer />);
    fireEvent.click(screen.getByRole("button", { name: /^Mode: Seimbang/ }));
    expect(screen.getAllByRole("menuitemradio").map((item) => item.textContent)).toEqual([
      expect.stringContaining("Cepat"), expect.stringContaining("Seimbang"), expect.stringContaining("Mendalam")]);
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Mendalam/ }));
    expect(screen.getByRole("button", { name: /^Mode: Mendalam/ })).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("viper:prefs:v1")!).effort).toBe("high");
  });

  it("fillComposer puts a starter in the box without sending; while Viper asks, the box answers", async () => {
    const driver = new FakeDriver();
    mount(driver, <Composer />);
    act(() => fillComposer("Tampilkan profil karyawan bernama "));
    await waitFor(() => expect((screen.getByLabelText("Tanya Viper") as HTMLTextAreaElement).value).toBe("Tampilkan profil karyawan bernama "));
    expect(driver.send).not.toHaveBeenCalled();
    act(() => driver.setState({ status: "waiting_for_input", input: { question: "Agus yang mana?" } }));
    const box = screen.getByLabelText("Jawab pertanyaan Viper");
    fireEvent.change(box, { target: { value: "Agus Setiawan" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(driver.answerInput).toHaveBeenCalledWith("Agus Setiawan");
  });

  it("attaches, previews, removes, rejects invalid files, and sends images with options", async () => {
    const createUrlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:preview-1");
    const revokeUrlSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input instanceof Request ? input.url : "";
      if (url.includes("/api/attachment")) {
        return new Response(JSON.stringify({ relativePath: "input/photo_1.png" }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    });

    const driver = new FakeDriver();
    mount(driver, <Composer />);
    const fileInput = screen.getByLabelText("Pilih file media") as HTMLInputElement;

    const badFile = new File(["hello"], "notes.txt", { type: "text/plain" });
    fireEvent.change(fileInput, { target: { files: [badFile] } });
    expect(await screen.findByRole("alert")).toBeTruthy();

    const imageFile = new File(["pngbytes"], "photo.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [imageFile] } });
    expect(await screen.findByText("photo.png")).toBeTruthy();
    expect(createUrlSpy).toHaveBeenCalledWith(imageFile);

    fireEvent.click(screen.getByRole("button", { name: "Hapus lampiran" }));
    expect(screen.queryByText("photo.png")).toBeNull();
    expect(revokeUrlSpy).toHaveBeenCalledWith("blob:preview-1");

    fireEvent.change(fileInput, { target: { files: [imageFile] } });
    expect(await screen.findByText("photo.png")).toBeTruthy();
    const box = screen.getByLabelText("Tanya Viper");
    fireEvent.change(box, { target: { value: "Tolong cek gambar ini" } });
    fireEvent.keyDown(box, { key: "Enter" });

    await waitFor(() => expect(driver.sent).toHaveLength(1));
    expect(driver.sent[0]).toEqual({
      text: "Tolong cek gambar ini\n\n[File lampiran tersimpan di workspace: input/photo_1.png]",
      options: {
        effort: "medium",
        image: { data: expect.stringMatching(/^data:image\/png;base64,/), mimeType: "image/png", name: "photo.png" },
      },
    });
  });
});

describe("History", () => {
  const now = Date.UTC(2026, 10, 18, 12);
  const items: ConversationSummary[] = [
    { id: "a", title: "Hari ini", updatedAt: now - 1000 },
    { id: "b", title: "Kemarin", updatedAt: now - 2 * 86_400_000 },
    { id: "c", title: "Lama", updatedAt: now - 30 * 86_400_000 },
  ];

  it("groups by recency with pinned first", () => {
    expect(groupConversations(items, ["c"], now).map((group) => [group.key, group.items.map((item) => item.id)])).toEqual([
      ["pinned", ["c"]], ["today", ["a"]], ["week", ["b"]]]);
  });

  it("delete asks for confirmation, deletes on the host and reloads the list; pin moves a chat on top", async () => {
    const driver = new FakeDriver();
    driver.list = items.map((item) => ({ ...item, updatedAt: Date.now() }));
    mount(driver, <HistoryList onSelect={() => undefined} />);
    await screen.findByRole("button", { name: "Kemarin" });
    fireEvent.click(screen.getByRole("button", { name: "Opsi obrolan: Lama" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Sematkan" }));
    expect(await screen.findByRole("region", { name: "Disematkan" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Opsi obrolan: Kemarin" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Hapus" }));
    expect(driver.deleteConversation).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Hapus" }));
    await waitFor(() => expect(driver.deleteConversation).toHaveBeenCalledWith("b"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Kemarin" })).toBeNull());
  });
});

describe("History search and rename", () => {
  it("search filters titles; rename saves on Enter and Escape cancels", async () => {
    const driver = new FakeDriver();
    driver.list = [{ id: "a", title: "Absensi November", updatedAt: Date.now() }, { id: "b", title: "Profil Ardi", updatedAt: Date.now() }];
    mount(driver, <HistoryList onSelect={() => undefined} />);
    await screen.findByRole("button", { name: "Profil Ardi" });
    fireEvent.change(screen.getByPlaceholderText("Cari obrolan"), { target: { value: "absen" } });
    expect(screen.queryByRole("button", { name: "Profil Ardi" })).toBeNull();
    expect(screen.getByRole("button", { name: "Absensi November" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Opsi obrolan: Absensi November" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Ganti nama" }));
    const field = screen.getByLabelText("Ganti nama");
    fireEvent.change(field, { target: { value: "Absensi tim CS" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(driver.renameConversation).toHaveBeenCalledWith("a", "Absensi tim CS");
    fireEvent.click(screen.getByRole("button", { name: "Opsi obrolan: Absensi November" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Ganti nama" }));
    fireEvent.keyDown(screen.getByLabelText("Ganti nama"), { key: "Escape" });
    expect(driver.renameConversation).toHaveBeenCalledTimes(1);
  });
});

describe("Settings", () => {
  it("theme switches the document class; delete-all needs confirmation", async () => {
    const driver = new FakeDriver();
    mount(driver, <SettingsDialog open onClose={() => undefined} />);
    fireEvent.click(screen.getByRole("radio", { name: /Gelap/ }));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "English" }));
    expect(await screen.findByRole("tab", { name: /Appearance|Tampilan/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: /Data/ }));
    fireEvent.click(screen.getByRole("button", { name: "Delete all" }));
    expect(driver.clearAllConversations).not.toHaveBeenCalled();
    const dialogs = screen.getAllByRole("dialog");
    fireEvent.click(within(dialogs.at(-1)!).getByRole("button", { name: "Delete all" }));
    await waitFor(() => expect(driver.clearAllConversations).toHaveBeenCalled());
  });
});

describe("Error banner and approval", () => {
  it("retry only for a failed run that may be retried; never for a failed delete", () => {
    const driver = new FakeDriver();
    driver.setState({ status: "failed", error: { kind: "provider", message: "Gagal" },
      messages: [{ id: "u", role: "user", text: "Halo", streaming: false, tools: [], createdAt: 1 }] });
    mount(driver, <ChatErrorBanner />);
    fireEvent.click(screen.getByRole("button", { name: "Coba lagi" }));
    expect(driver.retry).toHaveBeenCalledTimes(1);
    act(() => driver.setState({ error: { kind: "unknown", message: "Masih diproses", retryable: false } }));
    expect(screen.queryByRole("button", { name: "Coba lagi" })).toBeNull();
  });

  it("approval shows every argument in full and sends the decision once", async () => {
    const driver = new FakeDriver();
    driver.setState({ status: "waiting_for_approval", approval: { approvalId: "ap", toolName: "t", toolTitle: "Buat jadwal",
      summary: "Buat jadwal untuk Agus", arguments: { employee: "Agus Setiawan", shift: { name: "Pagi", start: "08:00" } }, expiresAt: null } });
    mount(driver, <ApprovalCard />);
    expect(screen.getByText('{"name":"Pagi","start":"08:00"}')).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tolak" }));
    await waitFor(() => expect(driver.decideApproval).toHaveBeenCalledWith("reject"));
  });
});

function within(element: HTMLElement) {
  return { getByRole: (role: string, options: { name: string | RegExp }) => screen.getAllByRole(role, options).find((node) => element.contains(node))! };
}

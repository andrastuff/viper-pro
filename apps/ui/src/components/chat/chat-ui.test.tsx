import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatProvider } from "@/lib/chat/use-chat";
import { ChatStore } from "@/lib/chat/store";
import type { ChatDriver, ChatState, ConversationSummary, SendOptions } from "@/lib/chat/types";
import { EMPTY_CHAT } from "@/lib/chat/types";
import { agentsApi } from "@/lib/agents/api";
import { claudeApi } from "@/lib/plugins/claude-api";
import { OPEN_SETTINGS_EVENT } from "@/lib/settings/navigation";
import { updatePrefs } from "@/lib/prefs";
import { ApprovalCard } from "./ApprovalCard";
import { ChatErrorBanner } from "./ChatErrorBanner";
import { ContextWindowBadge } from "./ContextWindowBadge";
import { Composer, fillComposer } from "./Composer";
import { HistoryList } from "./HistoryList";
import { SearchDialog } from "./SearchDialog";
import { MessageItem } from "./MessageItem";
import { SettingsDialog } from "./SettingsDialog";
import { extractUserAttachments } from "@/lib/chat/attachment-display";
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

beforeEach(() => { localStorage.clear(); updatePrefs({ theme: "system", locale: "id", effort: "medium", approvalMode: "ask", delegation: "auto", pinned: [] }); });
afterEach(() => { cleanup(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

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

    const emptyFile = new File([], "empty.txt", { type: "text/plain" });
    fireEvent.change(fileInput, { target: { files: [emptyFile] } });
    expect(await screen.findByRole("alert")).toBeTruthy();

    const docFile = new File(["hello"], "notes.txt", { type: "text/plain" });
    fireEvent.change(fileInput, { target: { files: [docFile] } });
    expect(await screen.findByText("notes.txt")).toBeTruthy();

    const imageFile = new File(["pngbytes"], "photo.png", { type: "image/png" });
    fireEvent.change(fileInput, { target: { files: [imageFile] } });
    expect(await screen.findByText("photo.png")).toBeTruthy();
    expect(createUrlSpy).toHaveBeenCalledWith(imageFile);

    // Attachments accumulate: the document and the photo are both listed.
    expect(screen.getAllByRole("button", { name: "Hapus lampiran" })).toHaveLength(2);
    fireEvent.click(screen.getAllByRole("button", { name: "Hapus lampiran" })[1]!);
    expect(screen.queryByText("photo.png")).toBeNull();
    expect(revokeUrlSpy).toHaveBeenCalledWith("blob:preview-1");
    fireEvent.click(screen.getByRole("button", { name: "Hapus lampiran" }));
    expect(screen.queryByText("notes.txt")).toBeNull();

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

  it("Tab turns the example placeholder into real text", () => {
    const driver = new FakeDriver();
    mount(driver, <Composer />);
    const box = screen.getByLabelText("Tanya Viper") as HTMLTextAreaElement;
    const example = box.placeholder;
    expect(example).not.toBe("");
    fireEvent.keyDown(box, { key: "Tab" });
    expect(box.value).toBe(example);
    // With text present, Tab no longer replaces anything.
    fireEvent.change(box, { target: { value: "saya sendiri" } });
    fireEvent.keyDown(box, { key: "Tab" });
    expect(box.value).toBe("saya sendiri");
  });

  it("sends several attached images in one message", async () => {
    vi.spyOn(URL, "createObjectURL").mockImplementation((file) => `blob:${(file as File).name}`);
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const file = (init?.body as FormData | undefined)?.get?.("file") as File | null | undefined;
      return new Response(JSON.stringify({ relativePath: `input/saved_${file?.name ?? "x"}` }), { status: 200 });
    });

    const driver = new FakeDriver();
    mount(driver, <Composer />);
    const fileInput = screen.getByLabelText("Pilih file media") as HTMLInputElement;
    expect(fileInput.multiple).toBe(true);
    fireEvent.change(fileInput, { target: { files: [new File(["a"], "a.png", { type: "image/png" }), new File(["b"], "b.png", { type: "image/png" })] } });
    expect(await screen.findByText("a.png")).toBeTruthy();
    expect(await screen.findByText("b.png")).toBeTruthy();

    const box = screen.getByLabelText("Tanya Viper");
    fireEvent.change(box, { target: { value: "Bandingkan" } });
    fireEvent.keyDown(box, { key: "Enter" });

    await waitFor(() => expect(driver.sent).toHaveLength(1));
    const options = driver.sent[0]!.options as { images?: { name?: string }[] };
    expect(options.images?.map((item) => item.name)).toEqual(["a.png", "b.png"]);
    expect(driver.sent[0]!.text).toContain("input/saved_a.png");
    expect(driver.sent[0]!.text).toContain("input/saved_b.png");
  });

  it("exposes ApprovalModePicker outside and puts agent/sub-agent settings into gear menu and slash commands", async () => {
    vi.stubEnv("STANDALONE_AUTH", "true");
    vi.spyOn(agentsApi, "profiles").mockResolvedValue({
      ok: true,
      data: { enabled: true, builtin: [], custom: [], tools: [] },
    });

    const driver = new FakeDriver();
    mount(driver, <Composer />);

    // Approval picker is accessible directly in Composer bar
    fireEvent.click(screen.getByRole("button", { name: /^Tanya Izin/i }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Selalu izinkan/i }));
    expect(JSON.parse(localStorage.getItem("viper:prefs:v1")!).approvalMode).toBe("always_allow");
    fireEvent.click(screen.getByRole("button", { name: /^Selalu izinkan/i }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Tanya Izin/i }));
    expect(JSON.parse(localStorage.getItem("viper:prefs:v1")!).approvalMode).toBe("ask");

    // Gear menu holds sub-agent delegation and agent team settings
    const gearBtn = await screen.findByRole("button", { name: "Pengaturan agen dan opsi" });
    fireEvent.click(gearBtn);
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /Delegasi: Mati/i }));
    expect(JSON.parse(localStorage.getItem("viper:prefs:v1")!).delegation).toBe("off");

    const settingsEvents: unknown[] = [];
    window.addEventListener(OPEN_SETTINGS_EVENT, (e) => settingsEvents.push((e as CustomEvent).detail));
    fireEvent.click(gearBtn);
    fireEvent.click(await screen.findByRole("menuitem", { name: /Tim Agen & Sub-Agent/i }));
    expect(settingsEvents).toEqual([{ tab: "agents", agentId: undefined }]);

    // Slash command '/' opens agent/approval commands and executes without sending a chat message
    const box = screen.getByLabelText("Tanya Viper");
    fireEvent.change(box, { target: { value: "/allow" } });
    expect(await screen.findByRole("listbox", { name: "Daftar perintah slash" })).toBeTruthy();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(JSON.parse(localStorage.getItem("viper:prefs:v1")!).approvalMode).toBe("always_allow");

    fireEvent.change(box, { target: { value: "/delegasi" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(JSON.parse(localStorage.getItem("viper:prefs:v1")!).delegation).toBe("auto");
    expect(driver.send).not.toHaveBeenCalled();

    // Multi-word message starting with slash-like text sends normally instead of misfiring a command
    fireEvent.change(box, { target: { value: "/status error 500 di server" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(driver.send).toHaveBeenCalledWith("/status error 500 di server", expect.anything());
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

describe("History rename", () => {
  it("rename saves on Enter and Escape cancels", async () => {
    const driver = new FakeDriver();
    driver.list = [{ id: "a", title: "Absensi November", updatedAt: Date.now() }, { id: "b", title: "Profil Ardi", updatedAt: Date.now() }];
    mount(driver, <HistoryList onSelect={() => undefined} />);
    await screen.findByRole("button", { name: "Profil Ardi" });
    expect(screen.queryByPlaceholderText("Cari obrolan")).toBeNull();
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

describe("Global search dialog", () => {
  const actions = { onNewChat: vi.fn(), onOpenSettings: vi.fn() };
  const open = (driver: FakeDriver, onSelect = vi.fn(), onClose = vi.fn()) => {
    mount(driver, <SearchDialog open onClose={onClose} onSelect={onSelect} {...actions} />);
    return { onSelect, onClose };
  };

  it("filters chats by title, Enter opens the highlighted one and closes", async () => {
    const driver = new FakeDriver();
    driver.list = [{ id: "a", title: "Absensi November", updatedAt: 2 }, { id: "b", title: "Profil Ardi", updatedAt: 1 }];
    const { onSelect, onClose } = open(driver);
    await screen.findByRole("option", { name: /Profil Ardi/ });
    const box = screen.getByRole("combobox");
    fireEvent.change(box, { target: { value: "profil" } });
    expect(screen.queryByRole("option", { name: /Absensi November/ })).toBeNull();
    fireEvent.keyDown(box, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("b");
    expect(onClose).toHaveBeenCalled();
  });

  it("arrow keys move the selection and quick actions are searchable", async () => {
    const driver = new FakeDriver();
    driver.list = [{ id: "a", title: "Satu", updatedAt: 2 }];
    open(driver);
    await screen.findByRole("option", { name: /Satu/ });
    const box = screen.getByRole("combobox");
    expect(screen.getAllByRole("option")[0]?.getAttribute("aria-selected")).toBe("true");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]?.getAttribute("aria-selected")).toBe("true");
    fireEvent.change(box, { target: { value: "pengaturan" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(actions.onOpenSettings).toHaveBeenCalled();
  });

  it("shows an empty state when nothing matches", async () => {
    const driver = new FakeDriver();
    driver.list = [{ id: "a", title: "Satu", updatedAt: 2 }];
    open(driver);
    await screen.findByRole("option", { name: /Satu/ });
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "zzzz" } });
    expect(screen.getByText("Tidak ada hasil")).toBeTruthy();
  });
});

describe("Settings", () => {
  it("theme switches the document class; delete-all needs confirmation", async () => {
    const driver = new FakeDriver();
    mount(driver, <SettingsDialog open onClose={() => undefined} />);
    fireEvent.click(screen.getByRole("radio", { name: /Gelap/ }));
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "English" }));
    expect(await screen.findByRole("tab", { name: /General|Umum/ })).toBeTruthy();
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
    driver.setState({
      status: "failed", error: { kind: "provider", message: "Gagal" },
      messages: [{ id: "u", role: "user", text: "Halo", streaming: false, tools: [], createdAt: 1 }]
    });
    mount(driver, <ChatErrorBanner />);
    fireEvent.click(screen.getByRole("button", { name: "Coba lagi" }));
    expect(driver.retry).toHaveBeenCalledTimes(1);
    act(() => driver.setState({ error: { kind: "unknown", message: "Masih diproses", retryable: false } }));
    expect(screen.queryByRole("button", { name: "Coba lagi" })).toBeNull();
  });

  it("approval shows every argument in full and sends the decision once", async () => {
    const driver = new FakeDriver();
    driver.setState({
      status: "waiting_for_approval", approval: {
        approvalId: "ap", toolName: "t", toolTitle: "Buat jadwal",
        summary: "Buat jadwal untuk Agus", arguments: { employee: "Agus Setiawan", shift: { name: "Pagi", start: "08:00" } }, expiresAt: null
      }
    });
    mount(driver, <ApprovalCard />);
    expect(screen.getByText('{"name":"Pagi","start":"08:00"}')).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tolak" }));
    await waitFor(() => expect(driver.decideApproval).toHaveBeenCalledWith("reject"));
  });

  it("shows quick API Key switch + retry button on provider quota failure and renders ContextWindowBadge", async () => {
    vi.stubEnv("STANDALONE_AUTH", "true");
    vi.spyOn(claudeApi, "status").mockResolvedValue({
      ok: true,
      data: {
        connected: true, proConnected: true, hasEnvApiKey: true, activeAuthSource: "claude_pro",
        detected: false, models: [], mcpConnected: false, mcpConfigPath: "", launcherPath: "", toolsCount: 0, workspaceRoot: "",
      },
    });
    const switchSpy = vi.spyOn(claudeApi, "switchAuth").mockResolvedValue({
      ok: true,
      data: {
        connected: true, proConnected: true, hasEnvApiKey: true, activeAuthSource: "api_key",
        detected: false, models: [], mcpConnected: false, mcpConfigPath: "", launcherPath: "", toolsCount: 0, workspaceRoot: "",
      },
    });

    const driver = new FakeDriver();
    driver.setState({
      status: "failed",
      error: { kind: "provider", message: "Quota exceeded (429)" },
      messages: [{ id: "u", role: "user", text: "Analisis file ini ya", streaming: false, tools: [], createdAt: 1 }],
    });
    mount(driver, <><ContextWindowBadge /><ChatErrorBanner /></>);

    expect(screen.getByText(/\/ 1\.0M/i)).toBeTruthy();
    expect(screen.getByText("Model Limit Tercapai")).toBeTruthy();
    const switchBtn = await screen.findByRole("button", { name: /Pindah ke API Key \(\.env\) & Coba Lagi/i });
    fireEvent.click(switchBtn);
    await waitFor(() => expect(switchSpy).toHaveBeenCalledWith("api_key"));
    await waitFor(() => expect(driver.retry).toHaveBeenCalledTimes(1));
  });

  it("hides workspace attachment note text from user bubble, restores thumbnail from path, and opens Lightbox on click", () => {
    const raw = "masih error\n\n[File lampiran tersimpan di workspace: input/image_1795716216009.png]";
    const parsed = extractUserAttachments(raw);
    expect(parsed.cleanText).toBe("masih error");
    expect(parsed.attachments).toHaveLength(1);
    expect(parsed.attachments[0]!.previewUrl).toBe("/api/attachment?path=input%2Fimage_1795716216009.png");

    const driver = new FakeDriver();
    mount(driver, <MessageItem message={{ id: "m-img", role: "user", text: raw, streaming: false, tools: [], createdAt: 1 }} />);

    expect(screen.getByText("masih error")).toBeTruthy();
    expect(screen.queryByText(/File lampiran tersimpan di workspace/i)).toBeNull();

    const thumbBtn = screen.getByRole("button", { name: "Lihat gambar image_1795716216009.png" });
    const img = thumbBtn.querySelector("img");
    expect(img?.getAttribute("src")).toBe("/api/attachment?path=input%2Fimage_1795716216009.png");

    fireEvent.click(thumbBtn);
    expect(screen.getByRole("dialog", { name: "Preview image_1795716216009.png" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Perbesar" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Tutup preview" }));
    expect(screen.queryByRole("dialog", { name: "Preview image_1795716216009.png" })).toBeNull();
  });

  it("extracts attached document notes and renders a downloadable document chip", () => {
    const raw = "tolong ringkas\n\n[Dokumen terlampir dan tersimpan di workspace: input/laporan_123.pdf (4.2 MB). Gunakan tools seperti os_file_read, python_execute, atau skill_execute untuk membaca atau menganalisis isinya.]";
    const parsed = extractUserAttachments(raw);
    expect(parsed.cleanText).toBe("tolong ringkas");
    expect(parsed.attachments).toHaveLength(1);
    expect(parsed.attachments[0]!.isDocument).toBe(true);

    const driver = new FakeDriver();
    mount(driver, <MessageItem message={{ id: "m-doc", role: "user", text: raw, streaming: false, tools: [], createdAt: 2 }} />);
    expect(screen.getByText("tolong ringkas")).toBeTruthy();
    const link = screen.getByRole("link", { name: "laporan_123.pdf" });
    expect(link.getAttribute("href")).toBe("/api/attachment?path=input%2Flaporan_123.pdf");
  });
});

function within(element: HTMLElement) {
  return { getByRole: (role: string, options: { name: string | RegExp }) => screen.getAllByRole(role, options).find((node) => element.contains(node))! };
}

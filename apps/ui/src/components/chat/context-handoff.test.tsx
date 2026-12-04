import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatProvider } from "@/lib/chat/use-chat";
import { ChatStore } from "@/lib/chat/store";
import {
  buildHandoffSummary,
  clearPendingHandoff,
  setPendingHandoff,
  handoffConversationTitle,
  splitHandoffMessage,
} from "@/lib/chat/context-handoff";
import { EMPTY_CHAT, type ChatDriver, type ChatMessage, type ChatState, type ConversationSummary, type SendOptions } from "@/lib/chat/types";
import { updatePrefs } from "@/lib/prefs";
import { Composer } from "./Composer";
import { ContextReminderBanner } from "./ContextReminderBanner";
import { ContextWindowBadge } from "./ContextWindowBadge";
import { publishConversationUsage } from "@/lib/chat/conversation-usage";
import { MessageItem } from "./MessageItem";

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
  deleteConversation = vi.fn(async () => undefined);
  clearAllConversations = vi.fn(async () => undefined);
  setState(patch: Partial<ChatState>) { this.set(patch); }
}

function makeMsg(id: string, role: "user" | "assistant", text: string): ChatMessage {
  return { id, role, text, streaming: false, tools: [], createdAt: Date.now() };
}

const mount = (driver: FakeDriver, ui: React.ReactNode) => render(
  <ChatProvider driver={driver} onAuthRequired={() => undefined}>{ui}</ChatProvider>,
);

beforeEach(() => {
  localStorage.clear();
  clearPendingHandoff();
  updatePrefs({ theme: "system", locale: "id", effort: "medium", approvalMode: "ask", delegation: "auto", pinned: [] });
});

afterEach(() => {
  cleanup();
  clearPendingHandoff();
  vi.restoreAllMocks();
});

describe("buildHandoffSummary", () => {
  it("redacts secrets, keeps recent context & tool paths, and stays compact", () => {
    const msgs: ChatMessage[] = [
      makeMsg("1", "user", "Tolong audit modul auth pakai key sk-1234567890abcdef123456"),
      {
        id: "2",
        role: "assistant",
        text: "Audit selesai. Token Bearer supersecret_token_value_12345 sudah dibersihkan.",
        streaming: false,
        tools: [{ id: "t1", name: "os_file_read", title: "Baca auth", status: "succeeded", arguments: { path: "apps/core/src/auth.ts" } }],
        createdAt: Date.now(),
      },
    ];
    const summary = buildHandoffSummary({ conversationId: "conv-abc", messages: msgs });
    expect(summary).toContain("conv-abc");
    expect(summary).not.toContain("sk-1234567890");
    expect(summary).not.toContain("supersecret_token_value");
    expect(summary).toContain("os_file_read(apps/core/src/auth.ts)");
    expect(summary.length).toBeLessThanOrEqual(3200);
  });

  it("drops nested [KONTEKS LANJUTAN] wrappers and stale initial topic on topic shifts", () => {
    const msgs: ChatMessage[] = [
      makeMsg("1", "user", "[KONTEKS LANJUTAN]\nSesi sebelumnya: conv-old\n[/KONTEKS LANJUTAN]\nTopik awal video"),
      makeMsg("2", "assistant", "Ok video"),
      makeMsg("3", "user", "Perbaiki tombol UI"),
      makeMsg("4", "user", "Cek auth bridge"),
      makeMsg("5", "user", "Tambah unit test"),
    ];
    const summary = buildHandoffSummary({ conversationId: "conv-mid", messages: msgs });
    expect(summary).not.toContain("[KONTEKS LANJUTAN]");
    expect(summary).not.toContain("Topik awal video");
    expect(summary).toContain("Tambah unit test");
  });

  it("cuts at whole sentences/lines without mid-word ellipsis and preserves targets and artifacts", () => {
    const msgs: ChatMessage[] = [
      makeMsg("1", "user", "Audit server 147.139.204.254. Pastikan temuan valid. Jangan tebak angka log."),
      {
        id: "2",
        role: "assistant",
        text: "Laporan revisi 1 selesai. " + "Kalimat pemeriksaan lengkap kedua. ".repeat(25) + "**Laporan revisi 2: sedang dicek**",
        streaming: false,
        tools: [{ id: "t1", name: "os_file_write", title: "Tulis laporan", status: "succeeded", arguments: { path: "output/Laporan_204.pdf" } }],
        createdAt: Date.now(),
      },
    ];
    const summary = buildHandoffSummary({ conversationId: "conv-long", messages: msgs });
    expect(summary).toContain("147.139.204.254");
    expect(summary).toContain("output/Laporan_204.pdf");
    expect(summary.endsWith("…")).toBe(false);
    expect(summary).not.toContain("**Laporan revisi 2:…");
  });
});

describe("ContextWindowBadge & ContextReminderBanner", () => {
  it("stays hidden below 80% threshold and shows actionable options when context is dense", () => {
    const driver = new FakeDriver();
    driver.setState({ conversationId: "conv-1", messages: [makeMsg("1", "user", "Halo Viper")] });
    mount(driver, <ContextReminderBanner />);
    expect(screen.queryByRole("status")).toBeNull();

    act(() => {
      driver.setState({
        conversationId: "conv-2",
        messages: [makeMsg("m1", "user", "x".repeat(3_400_000))],
      });
    });
    expect(screen.getByText(/Konteks mulai penuh|Riwayat melewati jendela model/i)).toBeTruthy();

    const onNewChat = vi.fn();
    window.addEventListener("viper:new-chat", onNewChat);
    fireEvent.click(screen.getByRole("button", { name: /Pindah ke Chat Baru \(\+ Konteks\)/i }));
    window.removeEventListener("viper:new-chat", onNewChat);
    expect(onNewChat).toHaveBeenCalledTimes(1);
  });

  it("allows dismissing the reminder banner for the current conversation and persists across remount", () => {
    window.localStorage.clear();
    const driver = new FakeDriver();
    driver.setState({ conversationId: "conv-d1", messages: [makeMsg("m1", "user", "y".repeat(3_400_000))] });
    const view = mount(driver, <ContextReminderBanner />);
    fireEvent.click(screen.getByRole("button", { name: "Tutup pengingat konteks" }));
    expect(screen.queryByRole("status")).toBeNull();

    view.unmount();
    mount(driver, <ContextReminderBanner />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("auto-dismisses the reminder banner after 25 seconds and stays hidden on remount", () => {
    window.localStorage.clear();
    vi.useFakeTimers();
    try {
      const driver = new FakeDriver();
      driver.setState({ conversationId: "conv-auto-hide", messages: [makeMsg("m1", "user", "z".repeat(3_400_000))] });
      const view = mount(driver, <ContextReminderBanner />);
      expect(screen.getByRole("status")).toBeTruthy();

      act(() => {
        vi.advanceTimersByTime(25_000);
      });
      expect(screen.queryByRole("status")).toBeNull();

      view.unmount();
      mount(driver, <ContextReminderBanner />);
      expect(screen.queryByRole("status")).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("opens interactive popover when header ContextWindowBadge is clicked", () => {
    const driver = new FakeDriver();
    driver.setState({ conversationId: "conv-badge", messages: [makeMsg("1", "user", "Cek file")] });
    mount(driver, <ContextWindowBadge />);

    fireEvent.click(screen.getByRole("button", { name: /Perkiraan teks riwayat/i }));
    expect(screen.getByRole("dialog", { name: "Opsi konteks percakapan" })).toBeTruthy();

    const onNewChat = vi.fn();
    window.addEventListener("viper:new-chat", onNewChat);
    fireEvent.click(screen.getByRole("button", { name: "Chat Baru Kosong" }));
    window.removeEventListener("viper:new-chat", onNewChat);
    expect(onNewChat).toHaveBeenCalledTimes(1);
  });

  it("prefers real provider context metrics over UI char estimation in ContextReminderBanner", () => {
    window.localStorage.clear();
    const driver = new FakeDriver();
    driver.setState({ conversationId: "conv-real-low", messages: [makeMsg("m1", "user", "w".repeat(3_400_000))] });
    publishConversationUsage("conv-real-low", {
      conversation: { tokens: 50000, calls: 2, reportedCalls: 2 },
      run: {
        id: "r1", active: false, tokens: 50000, calls: 2, reportedCalls: 2,
        lastInput: { model: "sonnet", tokens: 45000, cacheReadTokens: 40000 },
        context: { windowTokens: 1000000, compactAtTokens: 102000, inputMessages: 80, selectedMessages: 18, omittedMessages: 62, intraTurnCount: 0 },
      },
    });
    mount(driver, <ContextReminderBanner />);
    expect(screen.queryByRole("status")).toBeNull();

    act(() => {
      driver.setState({ conversationId: "conv-real-high", messages: [makeMsg("m2", "user", "singkat")] });
      publishConversationUsage("conv-real-high", {
        conversation: { tokens: 180000, calls: 2, reportedCalls: 2 },
        run: {
          id: "r2", active: false, tokens: 180000, calls: 2, reportedCalls: 2,
          lastInput: { model: "deepseek-v4.1-flash", tokens: 170000, cacheReadTokens: 140000 },
          context: { windowTokens: 200000, compactAtTokens: 140000, inputMessages: 20, selectedMessages: 20, omittedMessages: 0, intraTurnCount: 0 },
        },
      });
    });
    expect(screen.getByText("Konteks mulai penuh (170k / 200k)")).toBeTruthy();
  });
});

describe("Composer with ComposerHandoffChip", () => {
  it("merges carried context into the first prompt of a new chat and clears afterward", () => {
    const driver = new FakeDriver();
    setPendingHandoff({
      sourceConversationId: "conv-old",
      summary: "Topik: Perbaikan login OAuth.\nFile: routes.ts",
      estimatedTokens: 15,
    });
    mount(driver, <Composer />);

    expect(screen.getByText(/Konteks sesi sebelumnya siap dibawa/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Lihat \/ Edit/i }));
    const summaryInput = screen.getByLabelText("Ringkasan konteks yang dibawa ke chat baru");
    fireEvent.change(summaryInput, { target: { value: "Topik final: Lanjutkan OAuth fix." } });

    const box = screen.getByLabelText("Tanya Viper");
    fireEvent.change(box, { target: { value: "Sekarang buat unit test-nya" } });
    fireEvent.keyDown(box, { key: "Enter" });

    expect(driver.sent).toHaveLength(1);
    expect(driver.sent[0]!.text).toContain("[KONTEKS LANJUTAN]\nTopik final: Lanjutkan OAuth fix.\n[/KONTEKS LANJUTAN]");
    expect(driver.sent[0]!.text).toContain("Sekarang buat unit test-nya");
    expect(screen.queryByText(/Konteks sesi sebelumnya siap dibawa/i)).toBeNull();
  });
});

describe("UserMessage handoff presentation", () => {
  it("parses and collapses carried handoff context behind a toggle while keeping the user bubble clean", () => {
    const raw = "[KONTEKS LANJUTAN]\nSesi sebelumnya: conv-42 (12 pesan; conversation_read tersedia jika perlu detail penuh).\nFile / tool aktif: Composer.tsx\n[/KONTEKS LANJUTAN]\n\nLanjutkan perbaikan UI.";
    expect(splitHandoffMessage(raw)).toEqual({
      handoff: "Sesi sebelumnya: conv-42 (12 pesan; conversation_read tersedia jika perlu detail penuh).\nFile / tool aktif: Composer.tsx",
      body: "Lanjutkan perbaikan UI.",
    });

    const driver = new FakeDriver();
    mount(driver, <MessageItem message={makeMsg("u1", "user", raw)} />);

    expect(screen.getByText("Lanjutkan perbaikan UI.")).toBeTruthy();
    expect(screen.getByText("Konteks sesi sebelumnya (12 pesan)")).toBeTruthy();
    expect(screen.queryByText(/Sesi sebelumnya: conv-42/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Lihat/i }));
    expect(screen.getByText(/Sesi sebelumnya: conv-42/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Tutup/i }));
    expect(screen.queryByText(/Sesi sebelumnya: conv-42/)).toBeNull();
  });

  it("derives clean conversation titles without [KONTEKS LANJUTAN] for new and legacy truncated titles", () => {
    expect(handoffConversationTitle("[KONTEKS LANJUTAN]\nSesi sebelumnya: c1\n[/KONTEKS LANJUTAN]\n\nPerbaiki sidebar")).toBe("Perbaiki sidebar");
    expect(handoffConversationTitle(
      "[KONTEKS LANJUTAN]\nSesi sebelumnya: c1\nPermintaan terakhir pengguna:\n- Audit infinite reload\n[/KONTEKS LANJUTAN]\n\nLanjutkan pekerjaan/pembahasan terakhir berdasarkan konteks di atas.",
    )).toBe("Audit infinite reload");
    expect(handoffConversationTitle("[KONTEKS LANJUTAN] Sesi sebelumnya: conv-123")).toBe("Percakapan");
    expect(handoffConversationTitle("[KONTEKS LANJUTAN] Sumber sesi: conv-123")).toBe("Percakapan");
    expect(handoffConversationTitle("Judul biasa")).toBe("Judul biasa");
  });
});

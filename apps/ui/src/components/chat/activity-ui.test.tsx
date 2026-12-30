import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatProvider } from "@/lib/chat/use-chat";
import { ChatStore } from "@/lib/chat/store";
import type { ChatDriver, ChatMessage, ChatState, SendOptions } from "@/lib/chat/types";
import { EMPTY_CHAT } from "@/lib/chat/types";
import { updatePrefs } from "@/lib/prefs";
import { ActivityTimeline } from "./ActivityTimeline";
import { Composer } from "./Composer";

class FakeDriver extends ChatStore implements ChatDriver {
  send = vi.fn<(text: string, options?: SendOptions) => Promise<void>>(async () => undefined);
  steer = vi.fn<(text: string, options?: SendOptions) => Promise<void>>(async () => undefined);
  removeQueued = vi.fn();
  stop = vi.fn(async () => undefined);
  retry = vi.fn(async () => undefined);
  decideApproval = vi.fn(async () => undefined);
  answerInput = vi.fn(async () => undefined);
  open = vi.fn(async () => undefined);
  reset = vi.fn(() => this.replace(EMPTY_CHAT));
  listConversations = vi.fn(async () => []);
  renameConversation = vi.fn(async () => undefined);
  deleteConversation = vi.fn(async () => undefined);
  clearAllConversations = vi.fn(async () => undefined);
  setState(patch: Partial<ChatState>) { this.set(patch); }
}

const mount = (driver: FakeDriver, ui: React.ReactNode) => render(<ChatProvider driver={driver} onAuthRequired={() => undefined}>{ui}</ChatProvider>);

const working: ChatMessage = {
  id: "a1", role: "assistant", text: "", streaming: true, createdAt: 0,
  activity: { startedAt: Date.now() - 65_000, steps: 3, thinking: false },
  tools: [
    { id: "t1", name: "os_file_read", title: "Os file read", status: "succeeded", arguments: { path: "src/main.ts" }, startedAt: 1000, endedAt: 1400, result: "export {}" },
    { id: "t2", name: "python_execute", title: "Python execute", status: "running", arguments: { file: "run.py" }, startedAt: Date.now() - 3000 },
  ],
  timeline: [{ kind: "note", id: "n1", text: "Saya baca kodenya dulu." }, { kind: "tool", id: "t1" }, { kind: "tool", id: "t2" }],
};

beforeEach(() => { localStorage.clear(); sessionStorage.clear(); updatePrefs({ theme: "system", locale: "id", effort: "medium", pinned: [] }); });
afterEach(cleanup);

describe("ActivityTimeline", () => {
  it.each([
    ["waiting_for_approval", "Menunggu persetujuan Anda"],
    ["waiting_for_input", "Menunggu jawaban Anda"],
  ] as const)("keeps %s visible even with the timeline collapsed", (status, label) => {
    const driver = new FakeDriver();
    driver.setState({ status, messages: [working] });
    mount(driver, <ActivityTimeline message={working} />);
    const toggle = screen.getByRole("button", { name: "Tampilkan atau sembunyikan proses" });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByRole("status").textContent).toBe(label);
    act(() => driver.setState({ status: "running" }));
    expect(screen.queryByText(label)).toBeNull();
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
  });

  it("preserves all 50 details as a live run settles and can be reopened", () => {
    const tools = Array.from({ length: 50 }, (_, index) => ({
      id: String(index), name: "os_file_read", title: "Read " + index, status: "succeeded" as const,
    }));
    const message: ChatMessage = { id: "many", role: "assistant", text: "", tools, streaming: true, createdAt: 0 };
    const driver = new FakeDriver();
    const { rerender } = mount(driver, <ActivityTimeline message={message} />);
    expect(screen.getAllByRole("button", { name: /^Detail Read / })).toHaveLength(50);
    rerender(<ChatProvider driver={driver}><ActivityTimeline message={{ ...message, streaming: false }} /></ChatProvider>);
    expect(screen.queryByRole("list")).toBeNull();
    const toggle = screen.getByRole("button", { name: "Tampilkan atau sembunyikan proses" });
    expect(toggle.textContent).toContain("50 tool");
    fireEvent.click(toggle);
    expect(screen.getAllByRole("button", { name: /^Detail Read / })).toHaveLength(50);
    fireEvent.click(screen.getByRole("button", { name: "Detail Read 49" }));
    expect(screen.getByText("Belum ada hasil.")).toBeTruthy();
  });

  it("distinguishes failed tools and unknown outcomes in the closed summary", () => {
    const message: ChatMessage = { id: "mixed", role: "assistant", text: "Ringkasan", streaming: false, createdAt: 0,
      tools: [{ id: "1", name: "os_file_read", title: "Read", status: "failed" },
        { id: "2", name: "os_file_edit", title: "Edit", status: "unknown" }] };
    mount(new FakeDriver(), <ActivityTimeline message={message} />);
    expect(screen.getByText("1 gagal")).toBeTruthy();
    expect(screen.getByText("1 hasil tidak pasti")).toBeTruthy();
  });

  it("shows the run clock and the steps top to bottom while working; a tool row opens its arguments and result", () => {
    mount(new FakeDriver(), <ActivityTimeline message={working} />);
    expect(screen.getByRole("status").textContent).toMatch(/^Bekerja · 1m 0[4-6]s$/);
    expect(screen.getByText("3 langkah model · 2 tool")).toBeTruthy();
    const items = screen.getAllByRole("listitem").map((item) => item.textContent ?? "");
    expect(items[0]).toBe("Saya baca kodenya dulu.");
    expect(items[1]).toContain("src/main.ts");
    expect(items[1]).toContain("400 ms");
    expect(items[2]).toContain("run.py");
    fireEvent.click(screen.getByRole("button", { name: "Detail Os file read" }));
    expect(screen.getByText(/"path": "src\/main.ts"/)).toBeTruthy();
    expect(screen.getByText("export {}")).toBeTruthy();
  });

  it("keeps counting model steps while a plan checklist is shown", () => {
    const planned: ChatMessage = {
      ...working,
      tools: [
        ...working.tools,
        { id: "p1", name: "os__progress_update", title: "Progress update", status: "succeeded", startedAt: 1500, endedAt: 1600,
          arguments: { progress: { goal: "Rilis", status: "working", completed: ["Pull"], next: ["Tes", "Build"] } } },
      ],
      timeline: [...(working.timeline ?? []), { kind: "tool", id: "p1" }],
    };
    mount(new FakeDriver(), <ActivityTimeline message={planned} />);
    expect(screen.getByText("rencana 2/3 · 3 langkah model · 3 tool")).toBeTruthy();
  });

  it("folds to one line when done and reopens on click; a plain answer has no timeline", () => {
    const done: ChatMessage = { ...working, streaming: false, activity: { startedAt: 0, endedAt: 12_000, steps: 3 },
      tools: working.tools.map((tool) => ({ ...tool, status: "succeeded" as const, endedAt: 5000 })) };
    const { rerender } = mount(new FakeDriver(), <ActivityTimeline message={done} />);
    const toggle = screen.getByRole("button", { name: "Tampilkan atau sembunyikan proses" });
    expect(toggle.textContent).toContain("Selesai dalam 12 s");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Saya baca kodenya dulu.")).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByText("Saya baca kodenya dulu.")).toBeTruthy();
    rerender(<ChatProvider driver={new FakeDriver()} onAuthRequired={() => undefined}>
      <ActivityTimeline message={{ id: "a2", role: "assistant", text: "Halo", streaming: false, tools: [], createdAt: 0 }} />
    </ChatProvider>);
    expect(screen.queryByRole("button", { name: "Tampilkan atau sembunyikan proses" })).toBeNull();
  });

  it("says Viper is thinking when no tool runs and no text streams", () => {
    mount(new FakeDriver(), <ActivityTimeline message={{ ...working, tools: [], timeline: [], activity: { startedAt: Date.now(), steps: 1, thinking: true } }} />);
    expect(screen.getByText("Berpikir…")).toBeTruthy();
  });

  it("shows a provisional preparation phase without creating a tool card", () => {
    mount(new FakeDriver(), <ActivityTimeline message={{ ...working, tools: [], timeline: [],
      activity: { startedAt: Date.now(), steps: 1, thinking: true, modelPhase: "tool_call" } }} />);
    expect(screen.getByText("Menyiapkan panggilan tool…")).toBeTruthy();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it("marks an ended partial run as paused", () => {
    mount(new FakeDriver(), <ActivityTimeline message={{ ...working, streaming: false,
      text: "Pekerjaan dihentikan karena mencapai batas token untuk mode ini. Ketik **lanjut** untuk melanjutkan.",
      activity: { startedAt: 0, endedAt: 12_000, steps: 3 },
    }} />);
    expect(screen.getByText("Dijeda setelah 12 s")).toBeTruthy();
    expect(screen.queryByText("Selesai dalam 12 s")).toBeNull();
  });

  it("summarizes sub-agent count in the timeline header and hides redundant agent steps except failures", () => {
    const withAgents: ChatMessage = {
      id: "a-sub", role: "assistant", text: "Hasil selesai", streaming: false, createdAt: 0,
      activity: { startedAt: 0, endedAt: 10_000, steps: 3 },
      tools: [
        { id: "r1", name: "os_file_read", title: "Read", status: "succeeded", arguments: { path: "README.md" } },
        { id: "sp1", name: "agent_spawn", title: "Agent spawn", status: "succeeded", arguments: { task: "Cek guard" }, resultData: { agent: { id: "c1", key: "guards", profile: "explorer", status: "queued" } } },
        { id: "wt1", name: "agent_wait", title: "Agent wait", status: "succeeded", arguments: {}, resultData: { reports: [{ id: "c1", key: "guards", profile: "explorer", status: "completed", report: "aman" }] } },
        { id: "sp2", name: "agent_spawn", title: "Agent spawn", status: "failed", arguments: { task: "Cek gagal" }, resultData: { error: "AGENT_LIMIT_REACHED" } },
      ],
      timeline: [{ kind: "tool", id: "r1" }, { kind: "tool", id: "sp1" }, { kind: "tool", id: "wt1" }, { kind: "tool", id: "sp2" }],
    };
    mount(new FakeDriver(), <ActivityTimeline message={withAgents} />);
    expect(screen.getByText(/2 tool/)).toBeTruthy();
    expect(screen.getByText(/1 sub-agen/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tampilkan atau sembunyikan proses" }));
    expect(screen.getByText("Read")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Detail Agent wait" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Detail Agent spawn" })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Detail Agent spawn" }));
    expect(screen.getByTestId("agent-tool-view").textContent).toMatch(/AGENT_LIMIT_REACHED/);
  });

  it("omits 0 tool on main timeline header when only sub-agents ran", () => {
    const subOnly: ChatMessage = {
      id: "a-sub-only", role: "assistant", text: "Selesai", streaming: false, createdAt: 0,
      tools: [
        { id: "sp1", name: "agent_spawn", title: "Agent spawn", status: "succeeded", resultData: { agent: { id: "c1", key: "guards", profile: "explorer", status: "queued" } } },
        { id: "wt1", name: "agent_wait", title: "Agent wait", status: "succeeded", resultData: { reports: [{ id: "c1", key: "guards", profile: "explorer", status: "completed", report: "ok" }] } },
      ],
    };
    mount(new FakeDriver(), <ActivityTimeline message={subOnly} />);
    expect(screen.queryByText(/0 tool/)).toBeNull();
    expect(screen.getByText("Selesai")).toBeTruthy();
    expect(screen.getByText(/1 sub-agen/)).toBeTruthy();
  });

  it("shows approval-deferred sibling tools as ditunda instead of failed", () => {
    const deferredMsg: ChatMessage = {
      id: "a-def", role: "assistant", text: "Selesai", streaming: false, createdAt: 0,
      activity: { startedAt: 0, endedAt: 3_000, steps: 2 },
      tools: [
        {
          id: "m1",
          name: "viper_memory_search",
          title: "Memori pengguna",
          status: "failed",
          arguments: { query: "Workin IP server" },
          resultData: { error: "Not executed while another call in this step awaits approval; call again after approval if still needed." },
          result: '{\n  "error": "Not executed while another call in this step awaits approval; call again after approval if still needed."\n}',
        },
      ],
      timeline: [{ kind: "tool", id: "m1" }],
    };
    const { container } = mount(new FakeDriver(), <ActivityTimeline message={deferredMsg} />);
    expect(container.querySelector(".text-destructive")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Tampilkan atau sembunyikan proses" }));
    expect(screen.getByText("ditunda")).toBeTruthy();
    expect(screen.queryByText("gagal")).toBeNull();
  });
});

describe("Composer while Viper works", () => {
  it("stays open: Enter steers the run, Stop is always there; a host without steering queues instead", () => {
    const driver = new FakeDriver();
    driver.setState({ status: "running", conversationId: "c1" });
    mount(driver, <Composer />);
    const box = screen.getByLabelText("Arahkan Viper selagi bekerja…") as HTMLTextAreaElement;
    expect(box.disabled).toBe(false);
    expect(screen.getByRole("button", { name: "Hentikan" })).toBeTruthy();
    fireEvent.change(box, { target: { value: "Pakai tabel" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(driver.steer).toHaveBeenCalledWith("Pakai tabel", { effort: "medium" });
    expect(driver.send).not.toHaveBeenCalled();
    act(() => driver.setState({ canSteer: false, queued: [{ id: "q1", text: "Lalu ringkas" }] }));
    expect(screen.getByLabelText("Tulis pesan berikutnya, dikirim setelah Viper selesai")).toBeTruthy();
    expect(screen.getByText("Lalu ringkas")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Hapus dari antrean" }));
    expect(driver.removeQueued).toHaveBeenCalledWith("q1");
    fireEvent.click(screen.getByRole("button", { name: "Hentikan" }));
    expect(driver.stop).toHaveBeenCalled();
  });

  it("keeps the unsent draft per conversation across a remount (reload)", async () => {
    const driver = new FakeDriver();
    driver.setState({ conversationId: "c1" });
    const first = mount(driver, <Composer />);
    fireEvent.change(screen.getByLabelText("Tanya Viper"), { target: { value: "draft penting" } });
    first.unmount();
    mount(driver, <Composer />);
    await waitFor(() => expect((screen.getByLabelText("Tanya Viper") as HTMLTextAreaElement).value).toBe("draft penting"));
  });
});

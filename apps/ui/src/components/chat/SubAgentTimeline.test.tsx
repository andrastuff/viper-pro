import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n";
import type { ChatMessage } from "@/lib/chat/types";

const mocks = vi.hoisted(() => ({ useAgentActivity: vi.fn() }));
vi.mock("@/lib/chat/use-chat", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/chat/use-chat")>()),
  useAgentActivity: mocks.useAgentActivity,
}));

import { SubAgentTimeline } from "./SubAgentTimeline";

afterEach(() => { cleanup(); mocks.useAgentActivity.mockReset(); });

describe("SubAgentTimeline", () => {
  it("renders a live main-agent-style timeline expanded while working and shows live tool steps", () => {
    const liveMessage: ChatMessage = {
      id: "m1", role: "assistant", text: "", streaming: true, createdAt: 1000,
      activity: { startedAt: 1000, steps: 2 },
      tools: [
        {
          id: "sp1", name: "agent_spawn", title: "Agent spawn", status: "succeeded", startedAt: 1000, endedAt: 1050,
          arguments: { task: "Baca package.json" },
          resultData: { agent: { id: "child-1", key: "smoke-one", profile: "explorer", status: "queued" } },
        },
      ],
    };
    mocks.useAgentActivity.mockReturnValue({
      connected: true,
      activity: {
        status: "running", sequence: 4, updatedAt: 2200,
        history: [
          { id: "e1", kind: "run.started", at: 1100 },
          { id: "e2", kind: "tool.started", tool: "os_file_read", at: 1200 },
          { id: "e3", kind: "tool.completed", tool: "os_file_read", at: 1700 },
          { id: "e4", kind: "tool.started", tool: "os_shell_exec", at: 1800 },
        ],
      },
    });

    render(<I18nProvider><SubAgentTimeline message={liveMessage} /></I18nProvider>);
    expect(mocks.useAgentActivity).toHaveBeenCalledWith("child-1", true);
    expect(screen.getByTestId("sub-agent-badge")).toBeTruthy();
    const toggle = screen.getByRole("button", { name: "Tampilkan atau sembunyikan proses" });
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toMatch(/smoke-one/);
    expect(toggle.textContent).toMatch(/explorer/);
    expect(toggle.textContent).toMatch(/2 tool/);
    expect(screen.getByText("Read")).toBeTruthy();
    expect(screen.getByText("500 ms")).toBeTruthy();
    expect(screen.getByText("Shell")).toBeTruthy();
    expect(screen.getByText("Menjalankan…")).toBeTruthy();
    expect(screen.getByText("Baca package.json")).toBeTruthy();
    expect(screen.queryByText("Memproses langkah")).toBeNull();
  });

  it("says why a sub-agent ended partial, and does not colour it as a success", () => {
    const message: ChatMessage = { id: "m9", role: "assistant", text: "ok", streaming: false, createdAt: 1000, tools: [
      { id: "sp1", name: "agent_spawn", title: "Agent spawn", status: "succeeded", startedAt: 1000, endedAt: 1050,
        resultData: { agent: { id: "child-9", key: "audit", profile: "explorer", status: "queued" } } }] };
    for (const [partialKind, label] of [["answered", "Dijawab · ada langkah gagal"], ["unconfirmed", "Hasil belum pasti"],
      ["limit", "Terhenti di batas"], [undefined, "Sebagian"]] as const) {
      mocks.useAgentActivity.mockReturnValue({ connected: true, activity: { status: "partial", sequence: 1, updatedAt: 2200,
        history: [{ id: "e1", kind: "run.partial", at: 2200, ...(partialKind ? { partialKind } : {}) }] } });
      render(<I18nProvider><SubAgentTimeline message={message} /></I18nProvider>);
      const toggle = screen.getByRole("button", { name: "Tampilkan atau sembunyikan proses" });
      expect(toggle.textContent).toContain(`audit · ${label}`);
      expect(screen.getByTestId("sub-agent-badge").className).toMatch(/amber/);
      fireEvent.click(toggle);
      expect(screen.getAllByText(partialKind ? label : "Selesai sebagian").length).toBeGreaterThan(0);
      cleanup();
    }
  });

  it("shows live phase shimmer between tools and reconnect notice when stream drops", () => {
    const liveMessage: ChatMessage = {
      id: "m2", role: "assistant", text: "", streaming: true, createdAt: 1000,
      activity: { startedAt: 1000, steps: 1 },
      tools: [
        { id: "sp1", name: "agent_spawn", title: "Agent spawn", status: "succeeded", resultData: { agent: { id: "child-2", key: "guards", profile: "explorer", status: "queued" } } },
      ],
    };
    mocks.useAgentActivity.mockReturnValue({
      connected: false,
      activity: { status: "running", sequence: 2, updatedAt: 1500, history: [{ id: "e1", kind: "tool.started", tool: "os_grep", at: 1100 }, { id: "e2", kind: "tool.completed", tool: "os_grep", at: 1500 }] },
    });

    render(<I18nProvider><SubAgentTimeline message={liveMessage} /></I18nProvider>);
    expect(screen.getByText(/Menghubungkan ulang pemantauan/)).toBeTruthy();
  });

  it("folds completed sub-agents like the main timeline and expands to show task and report without polling", () => {
    const settledMessage: ChatMessage = {
      id: "m3", role: "assistant", text: "Selesai", streaming: false, createdAt: 1000,
      activity: { startedAt: 1000, endedAt: 9000, steps: 2 },
      tools: [
        { id: "sp1", name: "agent_spawn", title: "Agent spawn", status: "succeeded", startedAt: 1000, endedAt: 1020, arguments: { task: "Cek file" }, resultData: { agent: { id: "child-3", key: "smoke-two", profile: "explorer", status: "queued" } } },
        { id: "wt1", name: "agent_wait", title: "Agent wait", status: "succeeded", startedAt: 1100, endedAt: 7000, resultData: { reports: [{ id: "child-3", key: "smoke-two", profile: "explorer", status: "completed", report: "Semua aman.", tokens: 4200 }] } },
      ],
    };
    mocks.useAgentActivity.mockReturnValue({
      connected: false,
      activity: {
        status: "completed", sequence: 6, startedAt: 1000, updatedAt: 7000, toolCount: 3,
        history: [{ id: "e1", kind: "tool.started", tool: "os_file_read", at: 1200 }, { id: "e2", kind: "tool.completed", tool: "os_file_read", at: 1500 }],
      },
    });

    render(<I18nProvider><SubAgentTimeline message={settledMessage} /></I18nProvider>);
    expect(mocks.useAgentActivity).toHaveBeenCalledWith("child-3", false);
    const toggle = screen.getByRole("button", { name: "Tampilkan atau sembunyikan proses" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toMatch(/smoke-two · Selesai dalam 6 s/);
    expect(toggle.textContent).toMatch(/3 tool/);
    expect(toggle.textContent).not.toMatch(/token/);
    expect(screen.queryByText("Semua aman.")).toBeNull();

    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Cek file")).toBeTruthy();
    expect(screen.getByText("Semua aman.")).toBeTruthy();
    expect(screen.getByText("300 ms")).toBeTruthy();
    expect(screen.queryByText("Menjalankan…")).toBeNull();
  });

  it("never leaves tools stuck as running after a settled sub-agent finishes even if an end event was omitted", () => {
    const settledMessage: ChatMessage = {
      id: "m4", role: "assistant", text: "Selesai", streaming: false, createdAt: 1000,
      activity: { startedAt: 1000, endedAt: 9000, steps: 2 },
      tools: [
        { id: "sp1", name: "agent_spawn", title: "Agent spawn", status: "succeeded", startedAt: 1000, endedAt: 1020, resultData: { agent: { id: "child-4", key: "cf", profile: "explorer", status: "queued" } } },
        { id: "wt1", name: "agent_wait", title: "Agent wait", status: "succeeded", startedAt: 1100, endedAt: 7000, resultData: { reports: [{ id: "child-4", key: "cf", profile: "explorer", status: "completed", report: "done" }] } },
      ],
    };
    mocks.useAgentActivity.mockReturnValue({
      connected: false,
      activity: {
        status: "completed", sequence: 3, startedAt: 1000, updatedAt: 7000, toolCount: 1,
        history: [{ id: "e1", kind: "tool.started", tool: "os_grep", toolCallId: "c1", at: 1200 }],
      },
    });
    render(<I18nProvider><SubAgentTimeline message={settledMessage} /></I18nProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Tampilkan atau sembunyikan proses" }));
    expect(screen.getByText("Grep")).toBeTruthy();
    expect(screen.queryByText("Menjalankan…")).toBeNull();
  });
});

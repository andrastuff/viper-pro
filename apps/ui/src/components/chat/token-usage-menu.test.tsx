import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ConversationTokenUsage } from "@/lib/chat/conversation-usage";
import type { RunDiagnosis } from "@/lib/chat/run-diagnosis";
import { MockChatDriver } from "@/lib/chat/mock-driver";
import { ChatProvider } from "@/lib/chat/use-chat";
import { updatePrefs } from "@/lib/prefs";
import { TokenUsageMenu } from "./TokenUsageMenu";

class UsageDriver extends MockChatDriver {
  conversationTokenUsage = vi.fn<(id: string) => Promise<ConversationTokenUsage | null>>();
  runDiagnosis = vi.fn<(id: string, signal?: AbortSignal) => Promise<RunDiagnosis>>();
  selectForTest(id: string) { this.set({ conversationId: id, messages: [{ id: "m1", role: "user", text: "cek", tools: [], streaming: false, createdAt: 1 }] }); }
  setRunningForTest(id: string) { this.set({ conversationId: id, status: "running", messages: [{ id: "m1", role: "user", text: "cek", tools: [], streaming: false, createdAt: 1 }] }); }
}

function mount(driver: UsageDriver) {
  updatePrefs({ locale: "id" });
  return render(<ChatProvider driver={driver}><TokenUsageMenu /></ChatProvider>);
}

const run: NonNullable<ConversationTokenUsage["run"]> = {
  id: "run",
  active: false,
  tokens: 54000,
  calls: 6,
  reportedCalls: 6,
  inputTokens: 48000,
  outputTokens: 6000,
  cacheReadTokens: 42000,
  cacheWriteTokens: 1500,
  cacheInputTokens: 48000,
  lastInput: { model: "sonnet", tokens: 18000, cacheReadTokens: 16200, cacheWriteTokens: 400 },
  context: {
    windowTokens: 1000000,
    compactAtTokens: 102000,
    inputMessages: 44,
    selectedMessages: 20,
    omittedMessages: 24,
    intraTurnCount: 2,
  },
};

const usage: ConversationTokenUsage = {
  conversation: {
    tokens: 90100,
    calls: 10,
    reportedCalls: 10,
    inputTokens: 80000,
    outputTokens: 10100,
    cacheReadTokens: 64000,
    cacheWriteTokens: 2000,
    cacheInputTokens: 80000,
  },
  run,
};

afterEach(() => { cleanup(); vi.useRealTimers(); });

describe("TokenUsageMenu", () => {
  it("requests diagnosis only on click and shows the recorded times of the selected run", async () => {
    const driver = new UsageDriver();
    driver.selectForTest("chat");
    driver.conversationTokenUsage.mockResolvedValue(usage);
    driver.runDiagnosis.mockResolvedValue({ runId: "run", status: "completed", active: false, wallMs: 330000,
      modelCalls: 72, modelFailures: 0, measuredCalls: 72, inputTokens: 10000, freshInputTokens: 1234,
      modelMs: 242100, approvalCount: 67, pendingApprovals: 0, approvalWaitMs: 43735,
      toolAttempts: 72, toolMs: 7954, dominantMeasuredPhase: "model" });
    await act(async () => { mount(driver); });
    fireEvent.click(screen.getByRole("button", { name: "Penggunaan token" }));
    expect(driver.runDiagnosis).not.toHaveBeenCalled();
    const panel = within(screen.getByRole("dialog", { name: "Penggunaan token" }));
    fireEvent.click(panel.getByRole("button", { name: "Diagnosis run" }));
    expect(await panel.findByText("242,1 dtk · 72 panggilan")).toBeTruthy();
    expect(panel.getByText("330 dtk · Selesai")).toBeTruthy();
    expect(panel.getByText("1.234")).toBeTruthy();
    expect(driver.runDiagnosis).toHaveBeenCalledWith("run", expect.any(AbortSignal));
  });

  it("names why a run is partial and which steps failed, and still accepts an older server", async () => {
    const base: RunDiagnosis = { runId: "run", status: "partial", active: false, wallMs: 9000, modelCalls: 1, modelFailures: 0, measuredCalls: 1,
      inputTokens: 1, freshInputTokens: 1, modelMs: 1000, approvalCount: 0, pendingApprovals: 0, approvalWaitMs: 0, toolAttempts: 4, toolMs: 10, dominantMeasuredPhase: "model" };
    const cases: [Partial<RunDiagnosis>, string, string | null][] = [
      [{ partialKind: "answered", unsettledSteps: [{ tool: "os_shell_exec", failed: 2, unconfirmed: 0 }, { tool: "python_execute", failed: 1, unconfirmed: 0 }] },
        "9 dtk · Dijawab · ada langkah gagal", "os_shell_exec 2 gagal, python_execute 1 gagal"],
      [{ partialKind: "unconfirmed", unsettledSteps: [{ tool: "python_execute", failed: 1, unconfirmed: 1 }] }, "9 dtk · Hasil belum pasti", "python_execute 1 gagal, 1 belum pasti"],
      [{ partialKind: "limit", unsettledSteps: [] }, "9 dtk · Terhenti di batas", null],
      [{ partialKind: null, unsettledSteps: [] }, "9 dtk · Selesai sebagian", null],
      [{}, "9 dtk · Selesai sebagian", null],
    ];
    for (const [extra, status, steps] of cases) {
      const driver = new UsageDriver();
      driver.selectForTest("chat");
      driver.conversationTokenUsage.mockResolvedValue(usage);
      driver.runDiagnosis.mockResolvedValue({ ...base, ...extra });
      await act(async () => { mount(driver); });
      fireEvent.click(screen.getByRole("button", { name: "Penggunaan token" }));
      const panel = within(screen.getByRole("dialog", { name: "Penggunaan token" }));
      fireEvent.click(panel.getByRole("button", { name: "Diagnosis run" }));
      expect(await panel.findByText(status)).toBeTruthy();
      if (steps) expect(panel.getByText(steps)).toBeTruthy();
      else expect(panel.queryByText("Langkah bermasalah")).toBeNull();
      cleanup();
    }
  });

  it("shows real context pill, cache optimization, compaction counts, totals and quick actions", async () => {
    const driver = new UsageDriver();
    driver.selectForTest("chat");
    driver.conversationTokenUsage.mockResolvedValue(usage);
    await act(async () => { mount(driver); });

    const trigger = screen.getByRole("button", { name: "Penggunaan token" });
    expect(trigger.textContent).toContain("18k / 1.0M");
    expect(trigger.textContent).toContain("90% cache");
    expect(trigger.textContent).not.toContain("Ringkas");

    fireEvent.click(trigger);
    const panel = screen.getByRole("dialog", { name: "Penggunaan token" });
    expect(within(panel).getByText("18.000 / 1.000.000 (2%)")).toBeTruthy();
    expect(within(panel).getByText(/Compaction: Aktif · 24 pesan lama diringkas · 2 output tool dipadatkan/)).toBeTruthy();
    expect(within(panel).getByText("Prompt cache (terakhir)")).toBeTruthy();
    expect(within(panel).getByText("90%")).toBeTruthy();
    expect(within(panel).getByText("Dibaca 16.200 · Ditulis 400 dari 18.000")).toBeTruthy();
    expect(within(panel).getByText("Cache hit run")).toBeTruthy();
    expect(within(panel).getByText("87,5%")).toBeTruthy();
    expect(within(panel).getByText("Cache hit percakapan")).toBeTruthy();
    expect(within(panel).getByText("80%")).toBeTruthy();
    expect(within(panel).getByText("Run terakhir")).toBeTruthy();
    expect(within(panel).getByText("54.000")).toBeTruthy();
    expect(within(panel).getByText("Total percakapan")).toBeTruthy();
    expect(within(panel).getByText("90.100")).toBeTruthy();

    const onNewChat = vi.fn();
    window.addEventListener("viper:new-chat", onNewChat);
    fireEvent.click(within(panel).getByRole("button", { name: "Chat Baru Kosong" }));
    window.removeEventListener("viper:new-chat", onNewChat);
    expect(onNewChat).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("handles providers without cache write reporting honestly without inventing zero", async () => {
    const driver = new UsageDriver();
    driver.selectForTest("deepseek-chat");
    driver.conversationTokenUsage.mockResolvedValue({
      conversation: { tokens: 50000, calls: 3, reportedCalls: 3, inputTokens: 46000, outputTokens: 4000, cacheReadTokens: 36800, cacheWriteTokens: null, cacheInputTokens: 46000 },
      run: {
        id: "r1", active: false, tokens: 50000, calls: 3, reportedCalls: 3, inputTokens: 46000, outputTokens: 4000,
        cacheReadTokens: 36800, cacheWriteTokens: null, cacheInputTokens: 46000,
        lastInput: { model: "deepseek-v4.1-flash", tokens: 20000, cacheReadTokens: 16000, cacheWriteTokens: null },
        context: { windowTokens: 128000, compactAtTokens: 90000, inputMessages: 10, selectedMessages: 10, omittedMessages: 0, intraTurnCount: 0 },
      },
    });
    await act(async () => { mount(driver); });
    fireEvent.click(screen.getByRole("button", { name: "Penggunaan token" }));
    const panel = screen.getByRole("dialog", { name: "Penggunaan token" });
    expect(within(panel).getByText("Dibaca 16.000 dari 20.000 (write tidak dilaporkan)")).toBeTruthy();
    expect(within(panel).getByText("Compaction: Konteks utuh (belum dipadatkan)")).toBeTruthy();
  });

  it("ignores stale responses after switching chats and handles unavailable usage", async () => {
    const driver = new UsageDriver();
    driver.selectForTest("old");
    let finishOld: (value: ConversationTokenUsage) => void = () => undefined;
    driver.conversationTokenUsage.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; })).mockResolvedValue(null);
    mount(driver);
    act(() => driver.selectForTest("current"));
    fireEvent.click(screen.getByRole("button", { name: "Penggunaan token" }));
    expect(await screen.findByText("Data penggunaan token belum tersedia.")).toBeTruthy();
    await act(async () => finishOld(usage));
    expect(screen.queryByText("54.000")).toBeNull();
    expect(driver.conversationTokenUsage.mock.calls).toEqual([["old"], ["current"]]);
  });

  it("refreshes an active run only while the panel is open", async () => {
    vi.useFakeTimers();
    const driver = new UsageDriver();
    driver.selectForTest("chat");
    driver.conversationTokenUsage
      .mockResolvedValueOnce({ ...usage, run: { ...run, active: true } })
      .mockResolvedValue({ ...usage, run: { ...run, active: true, tokens: 56000 } });
    await act(async () => { mount(driver); });
    const trigger = screen.getByRole("button", { name: "Penggunaan token" });
    await act(async () => { fireEvent.click(trigger); });
    expect(screen.getByText("Run aktif")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(8_000); });
    expect(screen.getByText("56.000")).toBeTruthy();
    fireEvent.click(trigger);
    await act(async () => { await vi.advanceTimersByTimeAsync(16_000); });
    expect(driver.conversationTokenUsage).toHaveBeenCalledTimes(2);
  });

  it("shows 0 / window pill while busy before usage settles and polls live even when panel is closed", async () => {
    vi.useFakeTimers();
    const driver = new UsageDriver();
    driver.conversationTokenUsage
      .mockResolvedValueOnce(null)
      .mockResolvedValue({ ...usage, run: { ...run, active: true } });
    act(() => {
      driver.setRunningForTest("chat-live");
    });

    await act(async () => { mount(driver); });
    const trigger = screen.getByRole("button", { name: "Penggunaan token" });
    expect(trigger.textContent).toContain("0 / 1.0M");

    await act(async () => { await vi.advanceTimersByTimeAsync(2_100); });
    expect(trigger.textContent).toContain("18k / 1.0M");
    expect(trigger.textContent).toContain("90% cache");
  });
});

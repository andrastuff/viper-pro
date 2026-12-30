import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockChatDriver } from "@/lib/chat/mock-driver";
import type { PartialAnswer } from "@/lib/chat/partial-label";
import type { ChatMessage, ChatState } from "@/lib/chat/types";
import { ChatProvider } from "@/lib/chat/use-chat";
import { updatePrefs } from "@/lib/prefs";
import { Thread } from "./Thread";

class PartialDriver extends MockChatDriver {
  partialAnswers = vi.fn<(id: string) => Promise<readonly PartialAnswer[]>>(async () => []);
  show(patch: Partial<ChatState>) { this.set(patch); }
}

const question: ChatMessage = { id: "u1", role: "user", text: "cek server", streaming: false, tools: [], createdAt: 1 };
const answer = (id: string, extra: Partial<ChatMessage> = {}): ChatMessage =>
  ({ id: `bubble-${id}`, answerId: id, role: "assistant", text: `Jawaban ${id}`, streaming: false, tools: [], createdAt: 2, ...extra });

async function mount(driver: PartialDriver, locale: "id" | "en" = "id") {
  updatePrefs({ locale });
  await act(async () => { render(<ChatProvider driver={driver}><Thread onSuggestion={() => undefined} /></ChatProvider>); });
}

beforeEach(() => { localStorage.clear(); vi.stubEnv("NEXT_PUBLIC_VIPER_EDITION", "pro"); });
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe("sign on a partial run's answer", () => {
  it("shows why under that answer only, also in a conversation opened from history", async () => {
    const driver = new PartialDriver();
    driver.partialAnswers.mockResolvedValue([{ messageId: "m1", kind: "answered" }, { messageId: "m2", kind: "unconfirmed" }]);
    driver.show({ conversationId: "c1", status: "idle", messages: [question, answer("m1"), { ...question, id: "u2" }, answer("m2"), { ...question, id: "u3" }, answer("m3")] });
    await mount(driver);
    expect(driver.partialAnswers).toHaveBeenCalledWith("c1");
    expect(screen.getAllByText("Dijawab · ada langkah gagal")).toHaveLength(1);
    expect(screen.getAllByText("Hasil belum pasti")).toHaveLength(1);
    expect(screen.queryByText("Terhenti di batas")).toBeNull();
  });

  it("appears when a run ends, without asking the server while it works", async () => {
    const driver = new PartialDriver();
    driver.show({ conversationId: "c1", status: "running", messages: [question, answer("m1", { streaming: true })] });
    await mount(driver, "en");
    expect(driver.partialAnswers).not.toHaveBeenCalled();
    driver.partialAnswers.mockResolvedValue([{ messageId: "m1", kind: "answered" }]);
    await act(async () => { driver.show({ status: "partial", messages: [question, answer("m1")] }); });
    expect(screen.getByText("Answered · some steps failed")).toBeTruthy();
    expect(driver.partialAnswers).toHaveBeenCalledTimes(1);
  });

  it("adds no second sign to an answer that already says it stopped at a limit", async () => {
    const driver = new PartialDriver();
    driver.partialAnswers.mockResolvedValue([{ messageId: "m1", kind: "limit" }]);
    driver.show({ conversationId: "c1", status: "idle", messages: [question, answer("m1", { budgetClosing: "step_limit" })] });
    await mount(driver);
    expect(screen.getByText("Hasil sementara · Batas langkah")).toBeTruthy();
    expect(screen.queryByText("Terhenti di batas")).toBeNull();
  });

  it("drops the previous conversation's late reply, and a failing server leaves the chat usable", async () => {
    const driver = new PartialDriver();
    let late: (value: readonly PartialAnswer[]) => void = () => undefined;
    driver.partialAnswers.mockImplementationOnce(() => new Promise(resolve => { late = resolve; })).mockRejectedValueOnce(new Error("offline"));
    driver.show({ conversationId: "c1", status: "idle", messages: [question, answer("m1")] });
    await mount(driver);
    await act(async () => { driver.show({ conversationId: "c2", messages: [question, answer("m9")] }); });
    await act(async () => { late([{ messageId: "m9", kind: "answered" }]); });
    expect(screen.getByText("Jawaban m9")).toBeTruthy();
    expect(screen.queryByText("Dijawab · ada langkah gagal")).toBeNull();
  });

  it("does not call hosts without this Pro route", async () => {
    vi.stubEnv("NEXT_PUBLIC_VIPER_EDITION", "host");
    const driver = new PartialDriver();
    driver.show({ conversationId: "c1", status: "idle", messages: [question, answer("m1")] });
    await mount(driver);
    expect(driver.partialAnswers).not.toHaveBeenCalled();
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import type { ViperClient } from "@/lib/viper/client";
import type { ConversationSnapshot, DurableEvent, PublicMessage } from "@/lib/viper/types";
import { HttpChatDriver } from "./http-driver";
import { projectCheckEvidence } from "./project-check-evidence";

let seq = 0;
const ev = (runId: string, type: string, payload: Record<string, unknown> = {}): DurableEvent =>
  ({ eventId: `e${++seq}`, sequence: seq, runId, type, payload, occurredAt: 1000 + seq });
const text = (id: string, role: "user" | "assistant", value: string): PublicMessage => ({ id, role, content: [{ type: "text", text: value }] });

const older: PublicMessage[] = [text("u1", "user", "Jadwalkan tes"), text("a1", "assistant", "Sudah dijadwalkan.")];
const followupPrompt = text("u2", "user", "[Lanjutan terjadwal] cek");
const followupAnswer = text("a2", "assistant", "Hasil jadwal: berhasil.");

/** `snapshots` are returned in order by conversation(); the last one repeats. `events` feed the run stream. */
function fakeApi(snapshots: ConversationSnapshot[], events: DurableEvent[] = []) {
  let index = 0;
  const api = {
    conversation: vi.fn(async () => snapshots[Math.min(index++, snapshots.length - 1)]!),
    run: vi.fn(async () => ({ runId: "r2", conversationId: "c1", status: "completed", revision: 9 })),
    async *events() { for (const event of events) yield { cursor: `c${event.sequence}`, event }; },
  };
  return { api: api as unknown as ViperClient, raw: api };
}

const make = (api: ViperClient, idlePollMs = 5) => new HttpChatDriver(api, { reconnectDelaysMs: [0, 0], newId: () => `id${++seq}`, streamDelayMs: 0, idlePollMs });
const settle = async (driver: HttpChatDriver, done: (s: ReturnType<HttpChatDriver["getState"]>) => boolean) => {
  for (let i = 0; i < 400 && !done(driver.getState()); i += 1) await new Promise((resolve) => setTimeout(resolve, 2));
  return driver.getState();
};
const drivers: HttpChatDriver[] = [];
afterEach(() => { for (const driver of drivers.splice(0)) driver.reset(); window.sessionStorage.clear(); });

describe("HttpChatDriver idle watch", () => {
  it("opens with one recent page, polls status, then appends a run completed in another tab", async () => {
    const first = { conversationId: "c1", revision: 2, updatedAt: 1, messages: older, historyCursor: "first" };
    const ready = { ...first, revision: 4 };
    let changed = false;
    const conversationHistory = vi.fn(async (_: string, request: { mode: string }) => {
      if (request.mode === "recent") return first;
      if (request.mode === "status") return { ...(changed ? ready : first), messages: [] };
      return { ...ready, messages: [followupPrompt, followupAnswer], historyCursor: "next" };
    });
    const conversation = vi.fn();
    const driver = make({ conversationHistory, conversation } as unknown as ViperClient);
    drivers.push(driver);
    await driver.open("c1");
    expect(conversationHistory.mock.calls.map(([, query]) => query.mode)).toEqual(["recent"]);
    await settle(driver, () => conversationHistory.mock.calls.length >= 3);
    expect(conversationHistory.mock.calls.map(([, query]) => query.mode)).not.toContain("after");
    changed = true;
    await settle(driver, state => state.messages.at(-1)?.id === "a2");
    expect(conversationHistory).toHaveBeenCalledWith("c1", { mode: "after", cursor: "first" });
    expect(driver.getState().messages.map(message => message.id)).toEqual(["u1", "a1", "u2", "a2"]);
    expect(conversation).not.toHaveBeenCalled();
  });

  it("restores a check result when loading the first half of a split assistant turn", async () => {
    const checkCall: PublicMessage = {
      id: "call", role: "assistant", content: [],
      toolCalls: [{ id: "check-1", name: "os__os_project_check", arguments: {} }],
    };
    const checkResult: PublicMessage = {
      id: "result", role: "tool", toolCallId: "check-1", outcome: "success",
      content: [{ type: "json", data: { checks: [{ name: "typecheck", ok: true }, { name: "test", ok: false }] } }],
    };
    const first = { conversationId: "c1", revision: 4, updatedAt: 1, messages: [checkResult, followupAnswer],
      olderCursor: "older", historyCursor: "latest" };
    const api = { conversationHistory: vi.fn(async (_: string, query: { mode: string }) =>
      query.mode === "recent" ? first : { ...first, olderCursor: undefined, messages: [followupPrompt, checkCall] }) };
    const driver = make(api as unknown as ViperClient, 0);
    drivers.push(driver);
    await driver.open("c1");
    expect(driver.getState().messages.at(-1)?.text).toBe("Hasil jadwal: berhasil.");
    expect(await driver.loadOlderMessages()).toBe(true);
    const state = driver.getState();
    expect(state.messages.map(message => message.id)).toEqual(["u2", "call"]);
    expect(state.hasOlderMessages).toBe(false);
    expect(projectCheckEvidence(state.messages.at(-1)!.tools)?.checks).toEqual([
      { name: "typecheck", status: "passed" }, { name: "test", status: "failed" },
    ]);
  });

  it("a run started elsewhere (scheduled follow-up) while the chat is idle is attached and shown live", async () => {
    const idle: ConversationSnapshot = { conversationId: "c1", revision: 2, updatedAt: 1, messages: older };
    const busy: ConversationSnapshot = { conversationId: "c1", revision: 3, updatedAt: 2, messages: [...older, followupPrompt],
      activeRun: { id: "r2", status: "running", revision: 2, firstMessageId: "u2" } };
    const { api } = fakeApi([idle, idle, busy], [ev("r2", "run.started", { revision: 2 }),
      ev("r2", "message.completed", { message: followupAnswer }), ev("r2", "run.completed", { revision: 3 })]);
    const driver = make(api); drivers.push(driver);
    await driver.open("c1");
    expect(driver.getState().messages.map((m) => m.text)).toEqual(["Jadwalkan tes", "Sudah dijadwalkan."]);
    const state = await settle(driver, (s) => s.status === "completed" && s.messages.some((m) => m.text === "Hasil jadwal: berhasil."));
    expect(state.messages.map((m) => [m.role, m.text])).toEqual([
      ["user", "Jadwalkan tes"], ["assistant", "Sudah dijadwalkan."], ["user", "[Lanjutan terjadwal] cek"], ["assistant", "Hasil jadwal: berhasil."]]);
  });

  it("a short run that started and ended between two checks still shows up", async () => {
    const before: ConversationSnapshot = { conversationId: "c1", revision: 2, updatedAt: 1, messages: older };
    const after: ConversationSnapshot = { conversationId: "c1", revision: 4, updatedAt: 3, messages: [...older, followupPrompt, followupAnswer] };
    const { api } = fakeApi([before, before, after]);
    const driver = make(api); drivers.push(driver);
    await driver.open("c1");
    const state = await settle(driver, (s) => s.messages.length === 4);
    expect(state.messages.at(-1)?.text).toBe("Hasil jadwal: berhasil.");
    expect(state.status).not.toBe("running");
  });

  it("idlePollMs 0 turns the watch off; closing the conversation stops it", async () => {
    const snapshot: ConversationSnapshot = { conversationId: "c1", revision: 2, updatedAt: 1, messages: older };
    const off = fakeApi([snapshot]);
    const quiet = make(off.api, 0); drivers.push(quiet);
    await quiet.open("c1");
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(off.raw.conversation).toHaveBeenCalledTimes(1);

    const on = fakeApi([snapshot]);
    const watching = make(on.api, 5);
    await watching.open("c1");
    await settle(watching, () => on.raw.conversation.mock.calls.length >= 3);
    watching.reset();
    const calls = on.raw.conversation.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(on.raw.conversation.mock.calls.length).toBe(calls);
  });

  it("keeps the provider error and failed status when paged refresh syncs the local user message after run.failed", async () => {
    let statusRev = 1;
    let historyMessages: PublicMessage[] = [text("server-u1", "user", "halo")];
    const conversationHistory = vi.fn(async (_: string, request: { mode: string }) => {
      if (request.mode === "recent") {
        return { conversationId: "c1", revision: statusRev, updatedAt: 1, messages: historyMessages, historyCursor: "cur-1" };
      }
      if (request.mode === "status") return { conversationId: "c1", revision: statusRev, updatedAt: 1, messages: [] };
      return { conversationId: "c1", revision: statusRev, updatedAt: 2, messages: historyMessages, historyCursor: "cur-2" };
    });
    const api = {
      createConversation: vi.fn(async () => ({ conversationId: "c1", revision: 1, updatedAt: 1, messages: [] })),
      startRun: vi.fn(async () => ({ runId: "r1", conversationId: "c1", status: "queued" as const, revision: 1 })),
      conversationHistory,
      conversation: vi.fn(),
      async *events() {
        yield { cursor: "e1", event: ev("r1", "run.failed", { revision: 2, reason: { code: "UNKNOWN", message: "boom" } }) };
      },
    };
    const driver = make(api as unknown as ViperClient, 5);
    drivers.push(driver);

    await driver.send("halo");
    await settle(driver, () => conversationHistory.mock.calls.some(([, q]) => q.mode === "recent"));
    await new Promise((resolve) => setTimeout(resolve, 25));

    expect(driver.getState().status).toBe("failed");
    expect(driver.getState().error).toMatchObject({ kind: "provider", message: expect.stringContaining("tidak dapat menyelesaikan") });
    expect(driver.getState().messages.map((m) => [m.role, m.text])).toEqual([["user", "halo"]]);

    // A later foreign turn arriving on the same conversation clears the stale failed state.
    statusRev = 4;
    historyMessages = [followupPrompt, followupAnswer];
    await settle(driver, (s) => s.status === "idle" && s.messages.length === 3);
    expect(driver.getState().error).toBeNull();
  });

  it("preserves the local user message and failed error if paged refresh returns empty before startRun persists", async () => {
    const conversationHistory = vi.fn(async () => ({
      conversationId: "c1", revision: 1, updatedAt: 1, messages: [] as PublicMessage[], historyCursor: "cur-1",
    }));
    const api = {
      createConversation: vi.fn(async () => ({ conversationId: "c1", revision: 1, updatedAt: 1, messages: [] })),
      startRun: vi.fn(async () => { throw new Error("server error"); }),
      conversationHistory,
      conversation: vi.fn(),
    };
    const driver = make(api as unknown as ViperClient, 5);
    drivers.push(driver);

    await driver.send("halo");
    await settle(driver, () => conversationHistory.mock.calls.length >= 1);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(driver.getState().status).toBe("failed");
    expect(driver.getState().error).not.toBeNull();
    expect(driver.getState().messages.map((m) => m.text)).toEqual(["halo"]);
  });
});

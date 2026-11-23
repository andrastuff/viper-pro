import { afterEach, describe, expect, it, vi } from "vitest";
import { ViperApiError, type ViperClient } from "@/lib/viper/client";
import type { ConversationSnapshot, DurableEvent, PublicMessage } from "@/lib/viper/types";
import { HttpChatDriver } from "./http-driver";
import { argumentHint, beforeActiveTurn, formatDuration, timelineOf, withNote, withTools } from "./timeline";
import type { ChatMessage } from "./types";

let seq = 0;
const ev = (type: string, payload: Record<string, unknown> = {}, toolCallId?: string, occurredAt = 1000 + seq * 100): DurableEvent =>
  ({ eventId: `e${++seq}`, sequence: seq, runId: "r1", type, payload, occurredAt, ...(toolCallId ? { toolCallId } : {}) });
const call = (id: string, name: string, args: Record<string, unknown>) => ({ id, name, arguments: args });
const assistant = (text: string, toolCalls?: ReturnType<typeof call>[]): PublicMessage =>
  ({ id: `m${seq}`, role: "assistant", content: text ? [{ type: "text", text }] : [], ...(toolCalls ? { toolCalls } : {}) });
const toolResult = (toolCallId: string, data: unknown): PublicMessage =>
  ({ id: `tr${seq}`, role: "tool", toolCallId, outcome: "success", content: [{ type: "text", text: "OK" }, { type: "json", data }] });

/** Streams stay open until `release()` when `hold` is set, so a run can be "busy" during a test. */
function fakeApi(events: DurableEvent[], extra: Record<string, unknown> = {}, hold = false, before = 1) {
  let release!: () => void;
  const gate = hold ? new Promise<void>((resolve) => { release = resolve; }) : Promise.resolve();
  const api = {
    createConversation: vi.fn(async () => ({ conversationId: "c1", revision: 1, updatedAt: 1, messages: [] })),
    startRun: vi.fn<(...args: unknown[]) => Promise<{ runId: string; conversationId: string; status: "queued"; revision: number }>>(async () => ({ runId: "r1", conversationId: "c1", status: "queued" as const, revision: 1 })),
    run: vi.fn(async () => ({ runId: "r1", conversationId: "c1", status: "running", revision: 5 })),
    conversation: vi.fn(async (): Promise<ConversationSnapshot> => ({ conversationId: "c1", revision: 1, updatedAt: 1, messages: [] })),
    titleConversation: vi.fn(async () => ({ conversationId: "c1", title: "Judul" })),
    cancel: vi.fn(async () => ({})),
    steer: vi.fn(async () => ({ runId: "r1", conversationId: "c1", status: "running" as const, revision: 4, messageId: "m-steer" })),
    async *events() {
      for (const event of events.slice(0, before)) yield { cursor: `c${event.sequence}`, event };
      await gate;
      for (const event of events.slice(before)) yield { cursor: `c${event.sequence}`, event };
    },
  };
  Object.assign(api, extra);
  return { api: api as unknown as ViperClient, raw: api, release: () => release?.() };
}

const settle = async (driver: HttpChatDriver, done: (s: ReturnType<HttpChatDriver["getState"]>) => boolean) => {
  for (let i = 0; i < 300 && !done(driver.getState()); i += 1) await new Promise((resolve) => setTimeout(resolve, 1));
  return driver.getState();
};
const make = (fake: ReturnType<typeof fakeApi>) => new HttpChatDriver(fake.api, { reconnectDelaysMs: [0, 0], newId: () => `id${++seq}`, streamDelayMs: 0 });

afterEach(() => window.sessionStorage.clear());

describe("timeline helpers", () => {
  const base: ChatMessage = { id: "a", role: "assistant", text: "", streaming: false, tools: [], createdAt: 0 };

  it("keeps narration and tools in order, without duplicates, and fills arguments on known tools", () => {
    const tool = { id: "t1", name: "os_file_read", title: "Os file read", status: "running" as const };
    const next = withTools(withNote(withTools(withNote(base, "n1", " Membaca file "), [tool]), "n1", "again"), [{ ...tool, arguments: { path: "a.ts" } }]);
    expect(timelineOf(next)).toEqual([{ kind: "note", id: "n1", text: "Membaca file" }, { kind: "tool", id: "t1" }]);
    expect(next.tools).toHaveLength(1);
    expect(next.tools[0]?.arguments).toEqual({ path: "a.ts" });
    expect(timelineOf({ ...base, tools: [tool] })).toEqual([{ kind: "tool", id: "t1" }]);
  });

  it("formats durations and argument hints; the active turn is trimmed after the last user message", () => {
    expect([formatDuration(850), formatDuration(12_400), formatDuration(65_000), formatDuration(-5)]).toEqual(["850 ms", "12 s", "1m 05s", "0 ms"]);
    expect(argumentHint({ timeoutMs: 5, command: "npm   run\ntest" })).toBe("npm run test");
    expect(argumentHint({ path: "x".repeat(100) }, 10)).toBe("xxxxxxxxx…");
    const thread = [{ id: "u1", role: "user" }, { id: "a1", role: "assistant" }, { id: "u2", role: "user" }, { id: "a2", role: "assistant" },
      { id: "u3", role: "user" }, { id: "a3", role: "assistant" }];
    expect(beforeActiveTurn(thread).map((m) => m.id)).toEqual(["u1", "a1", "u2", "a2", "u3"]);
    expect(beforeActiveTurn(thread, "u2").map((m) => m.id), "the run's prompt, not its steering turn").toEqual(["u1", "a1", "u2"]);
    expect(beforeActiveTurn(thread, "gone").map((m) => m.id)).toHaveLength(5);
  });
});

describe("HttpChatDriver timeline", () => {
  it("narration goes to the timeline; tools carry arguments, results and engine durations; the run clock stops", async () => {
    const fake = fakeApi([ev("run.started", { revision: 2 }, undefined, 1000), ev("step.started", { index: 1 }, undefined, 1100),
      ev("message.completed", { message: assistant("Saya cek OS dulu.", [call("t1", "os__os_info", { verbose: "yes" })]) }, undefined, 1200),
      ev("tool.started", { tool: { name: "os_info" } }, "t1", 1300),
      ev("message.completed", { message: toolResult("t1", { platform: "win32" }) }, undefined, 1700),
      ev("tool.completed", { outcome: "success" }, "t1", 1700),
      ev("message.completed", { message: assistant("Windows 11.") }, undefined, 2000), ev("run.completed", { revision: 3 }, undefined, 2500)]);
    const driver = make(fake);
    await driver.send("OS apa?");
    const state = await settle(driver, (s) => s.status === "completed");
    const answer = state.messages[1]!;
    expect(answer.text).toBe("Windows 11.");
    expect(answer.timeline).toEqual([{ kind: "note", id: expect.any(String), text: "Saya cek OS dulu." }, { kind: "tool", id: "t1" }]);
    expect(answer.tools[0]).toMatchObject({ status: "succeeded", arguments: { verbose: "yes" }, startedAt: 1300, endedAt: 1700 });
    expect(answer.tools[0]?.result).toContain('"platform": "win32"');
    expect(answer.activity).toMatchObject({ startedAt: 1000, endedAt: 2500, steps: 1, thinking: false });
  });

  it("reload during a run: history of the active turn is replayed from events, not shown twice", async () => {
    const history: PublicMessage[] = [{ id: "u1", role: "user", content: [{ type: "text", text: "Lama" }] },
      { id: "a1", role: "assistant", content: [{ type: "text", text: "Jawaban lama" }] },
      { id: "u2", role: "user", content: [{ type: "text", text: "Baru" }] },
      { id: "a2", role: "assistant", content: [], toolCalls: [call("t9", "os_info", {})] }];
    const fake = fakeApi([ev("run.started", { revision: 2 }, undefined, 500),
      ev("message.completed", { message: assistant("", [call("t9", "os_info", {})]) }), ev("tool.started", { tool: { name: "os_info" } }, "t9")], {
      conversation: vi.fn(async () => ({ conversationId: "c1", revision: 3, updatedAt: 1, messages: history, activeRun: { id: "r1", status: "running", revision: 2 } })),
    }, true, 3);
    const driver = make(fake);
    await driver.open("c1");
    const state = await settle(driver, (s) => s.messages.at(-1)?.tools.some((t) => t.status === "running") ?? false);
    expect(state.status).toBe("running");
    expect(state.messages.map((m) => m.text)).toEqual(["Lama", "Jawaban lama", "Baru", ""]);
    expect(state.messages.at(-1)?.tools.map((t) => t.id)).toEqual(["t9"]);
    expect(state.messages.at(-1)?.activity?.startedAt).toBe(500);
    fake.release();
  });
});

describe("HttpChatDriver reload with steering", () => {
  it("a reload mid-run trims history at the run's prompt and replays its steering turn in place", async () => {
    const history: PublicMessage[] = [{ id: "u1", role: "user", content: [{ type: "text", text: "Baru" }] },
      { id: "a1", role: "assistant", content: [], toolCalls: [call("t1", "os_info", {})] },
      { id: "tr1", role: "tool", toolCallId: "t1", outcome: "success", content: [{ type: "text", text: "OK" }] },
      { id: "u-steer", role: "user", content: [{ type: "text", text: "Bahasa Inggris" }] }];
    const fake = fakeApi([ev("run.started", { revision: 2 }, undefined, 700),
      ev("message.completed", { message: assistant("", [call("t1", "os_info", {})]) }), ev("tool.started", { tool: { name: "os_info" } }, "t1"),
      ev("message.completed", { message: toolResult("t1", { ok: true }) }), ev("tool.completed", { outcome: "success" }, "t1"),
      ev("message.completed", { message: history[3] })], {
      conversation: vi.fn(async () => ({ conversationId: "c1", revision: 5, updatedAt: 1, messages: history,
        activeRun: { id: "r1", status: "running", revision: 3, firstMessageId: "u1" } })),
    }, true, 6);
    const driver = make(fake);
    await driver.open("c1");
    const state = await settle(driver, (s) => s.messages.some((m) => m.id === "u-steer"));
    expect(state.messages.map((m) => [m.role, m.text])).toEqual([["user", "Baru"], ["assistant", ""], ["user", "Bahasa Inggris"], ["assistant", ""]]);
    expect(state.messages[1]?.tools.map((t) => [t.id, t.status])).toEqual([["t1", "succeeded"]]);
    expect(state.messages[3]?.activity?.startedAt).toBe(700);
    fake.release();
  });
});

describe("HttpChatDriver steering", () => {
  it("steer accepted: shown as sent until the run reads it, then placed in the thread where the run read it", async () => {
    const userTurn = { id: "m-steer", role: "user", content: [{ type: "text", text: "Pakai format tabel" }] };
    const fake = fakeApi([ev("run.started", { revision: 2 }, undefined, 1000),
      ev("message.completed", { message: assistant("Draf.", [call("t1", "os_info", {})]) }), ev("tool.started", { tool: { name: "os_info" } }, "t1"),
      ev("tool.completed", { outcome: "success" }, "t1"), ev("message.completed", { message: userTurn }),
      ev("message.completed", { message: assistant("Tabel selesai.") }), ev("run.completed", { revision: 3 })], {}, true);
    const driver = make(fake);
    await driver.send("Buat laporan");
    await settle(driver, (s) => s.status === "running" && (s.messages[1]?.activity?.startedAt ?? 0) < 2000);
    await driver.steer("Pakai format tabel");
    expect(fake.raw.steer).toHaveBeenCalledWith("r1", expect.stringMatching(/^steer-/), "Pakai format tabel");
    expect(driver.getState().steering).toEqual([{ id: "m-steer", text: "Pakai format tabel" }]);
    expect(driver.getState().messages.map((m) => m.role), "not in the thread before the run reads it").toEqual(["user", "assistant"]);
    fake.release();
    const state = await settle(driver, (s) => s.status === "completed");
    expect(state.canSteer).toBe(true);
    expect(state.steering).toEqual([]);
    expect(state.queued ?? []).toEqual([]);
    expect(state.messages.map((m) => [m.role, m.text])).toEqual([["user", "Buat laporan"], ["assistant", ""], ["user", "Pakai format tabel"], ["assistant", "Tabel selesai."]]);
    expect(state.messages[1]?.tools.map((t) => t.id)).toEqual(["t1"]);
    expect(state.messages[2]?.id).toBe("m-steer");
    expect(state.messages[3]?.activity?.startedAt, "one run clock across bubbles").toBe(1000);
  });

  it("steering the run never read (cancelled first) goes back to the queue instead of being lost", async () => {
    const fake = fakeApi([ev("run.started", { revision: 2 }), ev("run.cancelled", { revision: 3 })], {}, true);
    const driver = make(fake);
    await driver.send("Tugas");
    await settle(driver, (s) => s.status === "running");
    await driver.steer("Tambahkan grafik");
    fake.release();
    const state = await settle(driver, (s) => s.status === "cancelled");
    expect(state.steering).toEqual([]);
    expect(state.queued?.map((q) => q.text)).toEqual(["Tambahkan grafik"]);
    expect(fake.raw.startRun).toHaveBeenCalledTimes(1);
  });

  it("host without steering (404): the message is queued, survives a reload and is sent after a completed run", async () => {
    const fake = fakeApi([ev("run.started", { revision: 2 }), ev("run.completed", { revision: 3 })], {
      steer: vi.fn(async () => { throw new ViperApiError(404, "NOT_FOUND", "NOT FOUND"); }),
    }, true);
    const driver = make(fake);
    await driver.send("Tugas panjang");
    await settle(driver, (s) => s.status === "running");
    await driver.steer("Lalu ringkas");
    await driver.steer("Hapus saya");
    expect(driver.getState().canSteer).toBe(false);
    const queued = driver.getState().queued ?? [];
    expect(queued.map((q) => q.text)).toEqual(["Lalu ringkas", "Hapus saya"]);
    expect(window.sessionStorage.getItem("viper:queue:c1")).toContain("Lalu ringkas");
    driver.removeQueued(queued[1]!.id);
    fake.release();
    await settle(driver, () => fake.raw.startRun.mock.calls.length === 2);
    expect(fake.raw.startRun.mock.calls[1]?.[1]).toBe("Lalu ringkas");
    expect(driver.getState().queued).toEqual([]);
    expect(window.sessionStorage.getItem("viper:queue:c1")).toBeNull();
  });

  it("a stopped run keeps the queue for the user; idle steer is a normal send", async () => {
    const fake = fakeApi([ev("run.started", { revision: 2 }), ev("run.cancelled", { revision: 3 })], {
      steer: vi.fn(async () => { throw new ViperApiError(404, "NOT_FOUND", "NOT FOUND"); }),
    }, true);
    const driver = make(fake);
    await driver.send("Tugas");
    await settle(driver, (s) => s.status === "running");
    await driver.steer("Nanti");
    fake.release();
    const state = await settle(driver, (s) => s.status === "cancelled");
    expect(state.queued?.map((q) => q.text)).toEqual(["Nanti"]);
    expect(fake.raw.startRun).toHaveBeenCalledTimes(1);
  });
});

describe("backend unreachable", () => {
  it("a proxy 5xx without the server's error body reads as 'server down, retry', not a generic failure", async () => {
    const { chatError } = await import("./http-mapping");
    const down = chatError(new ViperApiError(500, "HTTP_500", "Internal Server Error"));
    expect(down).toMatchObject({ kind: "network", retryable: true });
    expect(down.message).toMatch(/tidak aktif|dimulai ulang/);
    expect(chatError(new ViperApiError(500, "INTERNAL_ERROR", "x")).kind).toBe("unknown");
  });
});

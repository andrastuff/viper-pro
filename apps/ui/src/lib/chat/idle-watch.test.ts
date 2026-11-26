import { afterEach, describe, expect, it, vi } from "vitest";
import type { ViperClient } from "@/lib/viper/client";
import type { ConversationSnapshot, DurableEvent, PublicMessage } from "@/lib/viper/types";
import { HttpChatDriver } from "./http-driver";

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
});

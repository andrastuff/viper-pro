import { describe, expect, it, vi } from "vitest";
import type { ViperClient } from "@/lib/viper/client";
import type { DurableEvent, PublicMessage } from "@/lib/viper/types";
import { HttpChatDriver } from "./http-driver";
import { answerPayload } from "@/lib/ask-user/request";
import { shownAsCard } from "./ask-request";

let seq = 100;
const ev = (type: string, payload: Record<string, unknown> = {}): DurableEvent => ({ eventId: `e${++seq}`, sequence: seq, runId: "r1", type, payload });
const ask = { kind: "viper_ask_user_v1", question: "Server mana?", options: [{ id: "staging", label: "Staging", recommended: true }, { id: "prod", label: "Produksi" }],
  multiSelect: false, allowFreeText: true };
const asking: PublicMessage = { id: "q1", role: "assistant", content: [{ type: "text", text: "Server mana?\n1. Staging (rekomendasi)\n2. Produksi" },
  { type: "json", data: ask }] } as unknown as PublicMessage;

function fakeApi(history: PublicMessage[]) {
  const streams: DurableEvent[][] = [[ev("run.input_required", { question: "Server mana?\n1. Staging (rekomendasi)\n2. Produksi", revision: 4 })],
    [ev("run.completed", { revision: 6 })]];
  const api = {
    createConversation: vi.fn(async () => ({ conversationId: "c1", revision: 1, updatedAt: 1, messages: [] })),
    startRun: vi.fn(async () => ({ runId: "r1", conversationId: "c1", status: "queued" as const, revision: 1 })),
    run: vi.fn(async () => ({ runId: "r1", conversationId: "c1", status: "waiting_for_input", revision: 4, eventCursor: "snap", inputQuestion: "Server mana?" })),
    conversation: vi.fn(async () => ({ conversationId: "c1", revision: 2, updatedAt: 2, messages: history })),
    submitInput: vi.fn(async () => ({ runId: "r1", conversationId: "c1", status: "running" as const, revision: 6 })),
    titleConversation: vi.fn(async () => ({ conversationId: "c1", title: "t" })),
    async *events() { for (const event of streams.shift() ?? []) yield { cursor: `c${event.sequence}`, event }; },
  };
  return { api: api as unknown as ViperClient, raw: api };
}
const settle = async (driver: HttpChatDriver, done: (s: ReturnType<HttpChatDriver["getState"]>) => boolean) => {
  for (let i = 0; i < 300 && !done(driver.getState()); i += 1) await new Promise((resolve) => setTimeout(resolve, 1));
  return driver.getState();
};

describe("structured question in the chat driver", () => {
  it("attaches the structured request from the conversation and sends the card's answer with its json", async () => {
    const fake = fakeApi([{ id: "u0", role: "user", content: [{ type: "text", text: "audit" }] } as unknown as PublicMessage, asking]);
    const driver = new HttpChatDriver(fake.api, { reconnectDelaysMs: [0, 0], newId: () => `id${++seq}`, streamDelayMs: 0 });
    await driver.send("audit server");
    const state = await settle(driver, (s) => s.input?.request !== undefined);
    expect(state.status).toBe("waiting_for_input");
    expect(state.input?.request?.options.map((o) => o.id)).toEqual(["staging", "prod"]);
    const payload = answerPayload(state.input!.request!, { selected: ["staging"], freeText: "" });
    await driver.answerInput(payload.text, payload.data);
    expect(fake.raw.submitInput).toHaveBeenCalledWith("r1", expect.stringMatching(/^input-/), 4, "Staging",
      { kind: "ask_user_answer", selected: ["staging"] });
  });

  it("a question ends the asking turn: no spinner or clock keeps running on it after the answer", async () => {
    const fake = fakeApi([asking]);
    const driver = new HttpChatDriver(fake.api, { reconnectDelaysMs: [0, 0], newId: () => `id${++seq}`, streamDelayMs: 0 });
    await driver.send("bersihkan disk");
    await settle(driver, (s) => s.status === "waiting_for_input");
    const live = (s: ReturnType<HttpChatDriver["getState"]>) =>
      s.messages.filter((m) => m.role === "assistant" && (m.streaming || (m.activity !== undefined && m.activity.endedAt === undefined)));
    expect(live(driver.getState())).toEqual([]);
    await driver.answerInput("Staging");
    const done = await settle(driver, (s) => s.status === "completed");
    expect(live(done)).toEqual([]);
  });

  it("a plain question (no json block) stays text-only, answered by typing", async () => {
    const plain = { id: "q2", role: "assistant", content: [{ type: "text", text: "Server mana?" }] } as unknown as PublicMessage;
    const fake = fakeApi([plain]);
    const driver = new HttpChatDriver(fake.api, { reconnectDelaysMs: [0, 0], newId: () => `id${++seq}`, streamDelayMs: 0 });
    await driver.send("audit");
    await settle(driver, (s) => s.status === "waiting_for_input");
    await settle(driver, () => fake.raw.conversation.mock.calls.length > 0);
    expect(driver.getState().input?.request).toBeUndefined();
    await driver.answerInput("staging");
    expect(fake.raw.submitInput).toHaveBeenCalledWith("r1", expect.stringMatching(/^input-/), 4, "staging");
  });
});

describe("question text vs choice card", () => {
  const bubble = (id: string, role: "user" | "assistant") => ({ id, role, text: "t", streaming: false, tools: [], createdAt: 0 });
  const request = { question: "Q", options: [], multiSelect: false, allowFreeText: true };
  const messages = [bubble("a1", "assistant"), bubble("u1", "user"), { ...bubble("a2", "assistant"), askRequest: request }, bubble("a3", "assistant")];
  it("hides the question bubble while the card is open and preserves the other assistant text", () => {
    const waiting = { status: "waiting_for_input" as const, input: { question: "Q", request }, messages };
    expect(shownAsCard(waiting, "a2")).toBe(true);
    expect(shownAsCard(waiting, "a1")).toBe(false);
    expect(shownAsCard(waiting, "a3")).toBe(false);
    expect(shownAsCard({ ...waiting, input: { question: "Q" } }, "a2"), "a plain question has no card").toBe(false);
    expect(shownAsCard({ ...waiting, status: "running" as const }, "a2"), "answered: the text is back").toBe(false);
  });
});

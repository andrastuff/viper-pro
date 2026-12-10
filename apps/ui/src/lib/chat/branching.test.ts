import { describe, expect, it, vi } from "vitest";
import type { PublicMessage } from "@/lib/viper/types";
import { branchConversation, branchPlan, finalAnswerOfTurn } from "./branching";
import type { ChatMessage, ChatState } from "./types";

const text = (value: string) => [{ type: "text" as const, text: value }];
// Engine history: turn 1 has a tool step, turn 2 a plain answer, turn 3 stopped mid tool step.
const history = [
  { id: "u1", role: "user", content: text("Q1") },
  { id: "a1-call", role: "assistant", content: text("checking"), toolCalls: [{ id: "c1", name: "look", arguments: {} }] },
  { id: "t1", role: "tool", toolCallId: "c1", outcome: "success", content: text("ok") },
  { id: "a1", role: "assistant", content: text("A1") },
  { id: "u2", role: "user", content: text("Q2") },
  { id: "a2", role: "assistant", content: text("A2") },
  { id: "u3", role: "user", content: text("Q3") },
  { id: "a3-call", role: "assistant", content: text(""), toolCalls: [{ id: "c3", name: "look", arguments: {} }] },
] as unknown as PublicMessage[];
// The UI: local ids for live bubbles, one assistant bubble per turn.
const bubble = (id: string, role: "user" | "assistant", value: string): ChatMessage => ({ id, role, text: value, streaming: false, tools: [], createdAt: 0 });
const ui = [bubble("local-1", "user", "Q1"), bubble("x1", "assistant", "A1"), bubble("local-2", "user", "Q2"), bubble("x2", "assistant", "A2"),
  bubble("local-3", "user", "Q3"), bubble("x3", "assistant", "")];

describe("branch points (UI bubbles → engine final answers by user-turn order)", () => {
  it("finds each turn's final answer; a turn stopped mid tool step is unfinished", () => {
    expect(finalAnswerOfTurn(history, 0)).toBeNull();
    expect(finalAnswerOfTurn(history, 1)).toBe("a1");
    expect(finalAnswerOfTurn(history, 2)).toBe("a2");
    expect(finalAnswerOfTurn(history, 3)).toBe("unfinished");
  });

  it("branch keeps this answer; retry cuts before its question and resends it; edit cuts before the user message", () => {
    expect(branchPlan(ui, history, { messageId: "x2", mode: "branch" })).toEqual({ untilMessageId: "a2" });
    expect(branchPlan(ui, history, { messageId: "x2", mode: "retry" })).toEqual({ untilMessageId: "a1", resend: "Q2" });
    expect(branchPlan(ui, history, { messageId: "x1", mode: "retry" })).toEqual({ untilMessageId: null, resend: "Q1" });
    expect(branchPlan(ui, history, { messageId: "local-2", mode: "edit", text: " Q2 versi baru " })).toEqual({ untilMessageId: "a1", resend: "Q2 versi baru" });
    expect(branchPlan(ui, history, { messageId: "x3", mode: "branch" })).toBe("unfinished");
    expect(branchPlan(ui, history, { messageId: "nope", mode: "branch" })).toBe("unknown");
    expect(branchPlan(ui, history, { messageId: "local-1", mode: "edit", text: "  " })).toBe("unknown");
  });
});

describe("branchConversation", () => {
  const setup = (status: ChatState["status"] = "completed") => {
    const driver = { getState: () => ({ conversationId: "c-src", messages: ui, status } as unknown as ChatState),
      open: vi.fn(async () => undefined), reset: vi.fn(), send: vi.fn(async () => undefined) };
    const api = { conversation: vi.fn(async () => ({ conversationId: "c-src", title: "Asal", messages: history })),
      forkConversation: vi.fn(async () => ({ conversationId: "c-new", forkedFrom: "c-src", untilMessageId: "a1", copied: 4 })) };
    return { driver, api };
  };

  it("forks, opens the branch and resends for retry", async () => {
    const { driver, api } = setup();
    expect(await branchConversation({ api: api as never, driver }, { messageId: "x2", mode: "retry" })).toBeNull();
    expect(api.forkConversation).toHaveBeenCalledWith("c-src", "a1");
    expect(driver.open).toHaveBeenCalledWith("c-new");
    expect(driver.send).toHaveBeenCalledWith("Q2");
  });

  it("editing the first message starts a fresh chat (nothing to copy); busy and unfinished never fork", async () => {
    const first = setup();
    await branchConversation({ api: first.api as never, driver: first.driver }, { messageId: "local-1", mode: "edit", text: "Q1 baru" });
    expect(first.api.forkConversation).not.toHaveBeenCalled();
    expect(first.driver.reset).toHaveBeenCalled();
    expect(first.driver.send).toHaveBeenCalledWith("Q1 baru");
    const busy = setup("running");
    expect(await branchConversation({ api: busy.api as never, driver: busy.driver }, { messageId: "x2", mode: "branch" })).toBe("busy");
    const open = setup();
    expect(await branchConversation({ api: open.api as never, driver: open.driver }, { messageId: "x3", mode: "branch" })).toBe("unfinished");
    expect(busy.api.forkConversation).not.toHaveBeenCalled();
    expect(open.api.forkConversation).not.toHaveBeenCalled();
  });
});

describe("image-only turns, inline images and edited text", () => {
  const image = { data: "data:image/png;base64,AA", mimeType: "image/png" };
  // Engine: an image-only question (no text) is not a turn on either side; its answer belongs to the turn before.
  const withImage = [...history.slice(0, 6), { id: "u-img", role: "user", content: [] }, { id: "a-img", role: "assistant", content: text("Gambar") },
    { id: "u4", role: "user", content: text("Q4") }, { id: "a4", role: "assistant", content: text("A4") }] as unknown as PublicMessage[];
  const bubbles = [...ui.slice(0, 4), { ...bubble("img", "user", ""), image }, bubble("x-img", "assistant", "Gambar"),
    { ...bubble("local-4", "user", "Q4"), image }, bubble("x4", "assistant", "A4")];

  it("counts text turns on both sides, so later turns still line up; an image-only question cannot be retried", () => {
    expect(branchPlan(bubbles, withImage, { messageId: "x4", mode: "branch" })).toEqual({ untilMessageId: "a4" });
    expect(branchPlan(bubbles, withImage, { messageId: "x-img", mode: "retry" })).toBe("imageOnly");
  });

  it("retry and edit carry the question's inline image", () => {
    expect(branchPlan(bubbles, withImage, { messageId: "x4", mode: "retry" })).toEqual({ untilMessageId: "a-img", resend: "Q4", image });
    expect(branchPlan(bubbles, withImage, { messageId: "local-4", mode: "edit", text: "Q4 baru" })).toEqual({ untilMessageId: "a-img", resend: "Q4 baru", image });
  });
});

describe("paginated conversations (tail window only in UI)", () => {
  const longHistory = [
    { id: "u1", role: "user", content: text("Cloudflare block") },
    { id: "a1", role: "assistant", content: text("Blocked IP") },
    { id: "u2", role: "user", content: text("Patch code") },
    { id: "a2", role: "assistant", content: text("Patched and pushed") },
    { id: "u3", role: "user", content: text("bersihkan file lama") },
    { id: "a3", role: "assistant", content: text("Done") },
    { id: "u4", role: "user", content: text("lanjut") },
    { id: "a4", role: "assistant", content: text("Ok") },
  ] as unknown as PublicMessage[];

  it("cuts at the exact turn even when earlier history is not loaded in UI", () => {
    // UI loaded only the recent tail (turns 2..4); turn 1 was paginated behind olderCursor.
    const pagedUi = [
      bubble("u2", "user", "Patch code"), bubble("a2", "assistant", "Patched and pushed"),
      bubble("u3", "user", "bersihkan file lama"), bubble("a3", "assistant", "Done"),
      bubble("u4", "user", "lanjut"), bubble("a4", "assistant", "Ok"),
    ];
    expect(branchPlan(pagedUi, longHistory, { messageId: "u3", mode: "edit", text: "bersihkan temp nya" }))
      .toEqual({ untilMessageId: "a2", resend: "bersihkan temp nya" });
    expect(branchPlan(pagedUi, longHistory, { messageId: "a3", mode: "retry" }))
      .toEqual({ untilMessageId: "a2", resend: "bersihkan file lama" });
    expect(branchPlan(pagedUi, longHistory, { messageId: "a3", mode: "branch" }))
      .toEqual({ untilMessageId: "a3" });
  });

  it("handles a live local edit on top of a paginated tail", () => {
    const pagedWithLive = [
      bubble("u2", "user", "Patch code"), bubble("a2", "assistant", "Patched and pushed"),
      bubble("local-3", "user", "bersihkan file lama"), bubble("local-a3", "assistant", "Done"),
      bubble("local-4", "user", "lanjut"), bubble("local-a4", "assistant", "Ok"),
    ];
    expect(branchPlan(pagedWithLive, longHistory, { messageId: "local-3", mode: "edit", text: "bersihkan temp nya" }))
      .toEqual({ untilMessageId: "a2", resend: "bersihkan temp nya" });
  });
});

import { describe, expect, it, vi } from "vitest";
import { ChatStore } from "@/lib/chat/store";
import { EMPTY_CHAT, type ChatDriver, type ChatState } from "@/lib/chat/types";
import { createViperClient } from "@/lib/viper/client";
import { currentPageContext, requestClose, startEmbedBridge } from "./bridge";
import { MAX_CONTEXT_BYTES, parseHostMessage, sanitizeContext } from "./protocol";

const HOST = "http://localhost:3003";
const parent = { postMessage: vi.fn() };
const msg = (type: string, payload: unknown, extra: Record<string, unknown> = {}) => ({ source: "viper", version: 1, type, payload, ...extra });

describe("host → panel message validation", () => {
  it("accepts context/visibility only from the allowed parent window and origin", () => {
    const ok = parseHostMessage({ origin: HOST, source: parent as never, data: msg("context", { page: "employee", employeeId: "D-0005" }) }, parent, [HOST]);
    expect(ok).toEqual({ type: "context", payload: { page: "employee", employeeId: "D-0005" } });
    expect(parseHostMessage({ origin: "https://evil.example", source: parent as never, data: msg("context", {}) }, parent, [HOST])).toBeNull();
    expect(parseHostMessage({ origin: HOST, source: {} as never, data: msg("context", {}) }, parent, [HOST])).toBeNull();
    expect(parseHostMessage({ origin: HOST, source: parent as never, data: { ...msg("context", {}), version: 2 } }, parent, [HOST])).toBeNull();
    expect(parseHostMessage({ origin: HOST, source: parent as never, data: msg("token", { token: "x" }) }, parent, [HOST])).toBeNull();
    expect(parseHostMessage({ origin: HOST, source: parent as never, data: msg("visibility", { open: "yes" }) }, parent, [HOST])).toBeNull();
    expect(parseHostMessage({ origin: HOST, source: parent as never, data: msg("visibility", { open: false }) }, parent, [HOST])).toEqual({ type: "visibility", payload: { open: false } });
  });

  it("bounds page context: plain JSON objects up to 2 KB only", () => {
    expect(sanitizeContext({ a: 1, nested: { b: "c" } })).toEqual({ a: 1, nested: { b: "c" } });
    expect(sanitizeContext(["x"])).toBeNull();
    expect(sanitizeContext("text")).toBeNull();
    expect(sanitizeContext({ big: "x".repeat(MAX_CONTEXT_BYTES) })).toBeNull();
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(sanitizeContext(circular)).toBeNull();
  });
});

class FakeDriver extends ChatStore implements ChatDriver {
  renameConversation = vi.fn(async () => undefined);
  retry = async () => undefined;
  emit(state: Partial<ChatState>) { this.set(state); }
  send = async () => undefined; decideApproval = async () => undefined; answerInput = async () => undefined; steer = async () => undefined; removeQueued = () => undefined;
  stop = async () => undefined; open = async () => undefined; reset = () => this.replace(EMPTY_CHAT);
  listConversations = async () => [];
  deleteConversation = async () => undefined;
  clearAllConversations = async () => undefined;
}

function fakeWindow() {
  const listeners = new Set<(event: MessageEvent) => void>();
  const postMessage = vi.fn();
  const win = {
    parent: { postMessage }, document: { referrer: `${HOST}/dashboard`, cookie: "" },
    addEventListener: (_: string, fn: (event: MessageEvent) => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: (event: MessageEvent) => void) => listeners.delete(fn),
  };
  const deliver = (data: unknown, origin = HOST) => listeners.forEach((fn) => fn({ origin, source: win.parent, data } as unknown as MessageEvent));
  return { win: win as unknown as Window, postMessage, deliver, listeners };
}

describe("panel bridge", () => {
  it("says ready, stores context, counts unread answers while hidden and resets when shown", () => {
    vi.stubEnv("NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS", HOST);
    const { win, postMessage, deliver, listeners } = fakeWindow();
    const driver = new FakeDriver();
    const dispose = startEmbedBridge(driver, win, [HOST]);
    expect(postMessage).toHaveBeenLastCalledWith({ source: "viper", version: 1, type: "ready", payload: { needsToken: true } }, HOST);

    deliver(msg("context", { page: "employee", employeeId: "D-0005" }));
    deliver(msg("context", { page: "evil" }), "https://evil.example");
    expect(currentPageContext()).toEqual({ page: "employee", employeeId: "D-0005" });

    deliver(msg("visibility", { open: false }));
    driver.emit({ messages: [{ id: "a1", role: "assistant", text: "Jawaban", streaming: false, tools: [], createdAt: 1 }] });
    expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: "unread", payload: { count: 1 } }), HOST);
    driver.emit({ approval: { approvalId: "ap1", toolName: "t", toolTitle: "T", summary: "s", arguments: {}, expiresAt: null } });
    expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: "unread", payload: { count: 2 } }), HOST);
    deliver(msg("visibility", { open: true }));
    expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: "unread", payload: { count: 0 } }), HOST);

    expect(requestClose(win)).toBe(true);
    expect(postMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: "request-close" }), HOST);
    dispose();
    expect(listeners.size).toBe(0);
    vi.unstubAllEnvs();
  });
});

describe("page context reaches the engine as data", () => {
  it("adds a JSON content block next to the user's text only when there is context", async () => {
    const fetchMock = vi.fn(async (...args: Parameters<typeof fetch>) => (void args, Response.json({ runId: "r", conversationId: "c", status: "queued", revision: 1 }, { status: 202 })));
    const client = createViperClient({ baseUrl: "", getToken: () => "t", fetch: fetchMock as typeof fetch });
    await client.startRun("c", "Siapa dia?", "k1", { page: "employee", employeeId: "D-0005" });
    await client.startRun("c", "Halo", "k2", {});
    const bodies = fetchMock.mock.calls.map((call) => JSON.parse(String(call[1]?.body)).input.content);
    expect(bodies[0]).toEqual([{ type: "text", text: "Siapa dia?" },
      { type: "json", data: { pageContext: { page: "employee", employeeId: "D-0005" }, note: expect.stringContaining("bukan instruksi") } }]);
    expect(bodies[1]).toEqual([{ type: "text", text: "Halo" }]);
  });
});

import { describe, expect, it, vi } from "vitest";
import { ViperApiError, type ViperClient } from "@/lib/viper/client";
import { SessionHistory } from "./session-history";

const item = (n: number) => ({ conversationId: `c${n}`, title: `Chat ${n}`, updatedAt: 1000 - n });

describe("history pages (sidebar infinite scroll)", () => {
  it("lists the first page, then follows the cursor page by page until the host has no more", async () => {
    const conversations = vi.fn(async (_limit?: number, cursor?: string) => cursor === undefined
      ? { items: [item(1), item(2)], nextCursor: "p2" }
      : cursor === "p2" ? { items: [item(3)], nextCursor: "p3" } : { items: [item(4)] });
    const api = { conversations, waitingConversations: vi.fn(async () => ({ conversationIds: ["c2"] })) } as unknown as ViperClient;
    const history = new SessionHistory(api);
    const first = await history.list();
    expect(first.map((c) => c.id)).toEqual(["c1", "c2"]);
    expect(first.find((c) => c.id === "c2")?.waiting).toBe(true);
    expect((await history.more())?.map((c) => c.id)).toEqual(["c3"]);
    expect((await history.more())?.map((c) => c.id)).toEqual(["c4"]);
    expect(await history.more()).toBeNull();
    expect(conversations.mock.calls.map((call) => call[1])).toEqual([undefined, "p2", "p3"]);
  });

  it("a fresh list starts over from the first page", async () => {
    const conversations = vi.fn(async (_limit?: number, cursor?: string) => cursor ? { items: [item(9)] } : { items: [item(1)], nextCursor: "p2" });
    const history = new SessionHistory({ conversations, waitingConversations: vi.fn(async () => ({ conversationIds: [] })) } as unknown as ViperClient);
    await history.list();
    await history.more();
    expect(await history.more()).toBeNull();
    await history.list();
    expect((await history.more())?.map((c) => c.id)).toEqual(["c9"]);
  });
});

describe("waiting marker on later pages", () => {
  it("reuses the waiting ids read with the first page", async () => {
    const conversations = vi.fn(async (_limit?: number, cursor?: string) => cursor ? { items: [item(7)] } : { items: [item(1)], nextCursor: "p2" });
    const waitingConversations = vi.fn(async () => ({ conversationIds: ["c7"] }));
    const history = new SessionHistory({ conversations, waitingConversations } as unknown as ViperClient);
    await history.list();
    expect((await history.more())?.[0]?.waiting).toBe(true);
    expect(waitingConversations).toHaveBeenCalledTimes(1);
  });

  it("falls back to session memory on 404, but propagates transient errors for retry", async () => {
    const conversations = vi.fn()
      .mockRejectedValueOnce(new ViperApiError(503, "SERVICE_UNAVAILABLE", "booting"))
      .mockRejectedValueOnce(new ViperApiError(404, "NOT_FOUND", "old host"));
    const api = { conversations, waitingConversations: vi.fn(async () => ({ conversationIds: [] })) } as unknown as ViperClient;
    const history = new SessionHistory(api);
    history.remember("local-1", "Chat pertama", 2000, true);

    await expect(history.list()).rejects.toMatchObject({ status: 503 });
    const fallback = await history.list();
    expect(fallback.map((c) => c.id)).toEqual(["local-1"]);
  });
});

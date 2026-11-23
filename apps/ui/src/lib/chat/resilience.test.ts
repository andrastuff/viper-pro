import { afterEach, describe, expect, it, vi } from "vitest";
import { ViperApiError, type ViperClient } from "@/lib/viper/client";
import type { DurableEvent } from "@/lib/viper/types";
import { HttpChatDriver } from "./http-driver";
import { isTransient, withReconnect } from "./resilience";

const down = () => new ViperApiError(0, "NETWORK", "fetch failed");
const proxy = () => new ViperApiError(502, "HTTP_502", "Bad Gateway");

afterEach(() => vi.useRealTimers());

describe("resilience", () => {
  it("only an unreachable or restarting backend is transient; a real server answer is not", () => {
    expect([down(), proxy(), new ViperApiError(503, "CONNECTION_UNAVAILABLE", "x"), new ViperApiError(429, "RATE_LIMITED", "x")].every(isTransient)).toBe(true);
    expect([new ViperApiError(500, "INTERNAL_ERROR", "x"), new ViperApiError(409, "INVALID_STATE", "x"), new Error("x")].some(isTransient)).toBe(false);
  });

  it("retries transient failures with backoff, reports reconnecting, and stops on a real error", async () => {
    const states: boolean[] = [];
    let calls = 0;
    const result = await withReconnect(async () => { calls += 1; if (calls < 3) throw down(); return "ok"; }, (on) => states.push(on), [1, 1, 1]);
    expect(result).toBe("ok"); expect(calls).toBe(3); expect(states).toEqual([true, true, false]);
    let refused = 0;
    await expect(withReconnect(async () => { refused += 1; throw new ViperApiError(409, "INVALID_STATE", "busy"); }, () => undefined, [1, 1]))
      .rejects.toMatchObject({ code: "INVALID_STATE" });
    expect(refused).toBe(1);
  });
});

describe("HttpChatDriver through a backend restart", () => {
  it("a send while Pro restarts retries with the same idempotency key, then follows the run", async () => {
    vi.useFakeTimers();
    let attempts = 0; const keys: string[] = [];
    const event: DurableEvent = { eventId: "e1", sequence: 1, runId: "r1", type: "run.completed", payload: { revision: 2 } };
    const api = {
      createConversation: vi.fn(async () => ({ conversationId: "c1", revision: 1, updatedAt: 1, messages: [] })),
      startRun: vi.fn(async (_c: string, _t: string, key: string) => {
        keys.push(key); attempts += 1;
        if (attempts < 3) throw proxy();
        return { runId: "r1", conversationId: "c1", status: "queued" as const, revision: 1 };
      }),
      titleConversation: vi.fn(async () => ({ conversationId: "c1", title: "t" })),
      run: vi.fn(async () => ({ runId: "r1", conversationId: "c1", status: "completed", revision: 2 })),
      conversation: vi.fn(async () => ({ conversationId: "c1", revision: 1, updatedAt: 1, messages: [] })),
      async *events() { yield { cursor: "c1", event }; },
    } as unknown as ViperClient;
    let n = 0;
    const driver = new HttpChatDriver(api, { reconnectDelaysMs: [0], newId: () => `id${++n}`, streamDelayMs: 0 });
    const connection: (string | undefined)[] = [];
    driver.subscribe(() => connection.push(driver.getState().connection));
    const sending = driver.send("Halo");
    await vi.advanceTimersByTimeAsync(5_000);
    await sending;
    await vi.runAllTimersAsync();
    expect(attempts).toBe(3);
    expect(new Set(keys).size, "one idempotency key for every attempt").toBe(1);
    expect(connection).toContain("reconnecting");
    expect(driver.getState().connection).toBe("online");
    expect(driver.getState().status).toBe("completed");
    expect(driver.getState().error).toBeNull();
  });
});

describe("reconnect while the run is paused", () => {
  it("clears 'reconnecting' as soon as the stream reopens, even when no event follows (waiting for approval)", async () => {
    const { watchRun } = await import("./run-watcher");
    const states: boolean[] = []; let calls = 0;
    const controller = new AbortController();
    const events = async function* (): AsyncGenerator<import("@/lib/viper/client").EventStreamItem> {
      calls += 1;
      if (calls === 1) throw down();
      yield { cursor: undefined, open: true };
      await new Promise<void>((resolve) => controller.signal.addEventListener("abort", () => resolve(), { once: true }));
    };
    const watching = watchRun("r1", controller.signal, {
      events: events as unknown as ViperClient["events"], delays: [0], cursor: () => undefined, onItem: () => false,
      isOver: () => false, resync: async () => false, fail: () => undefined, reconnecting: (on) => states.push(on),
    });
    for (let i = 0; i < 50 && states.length < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    controller.abort();
    await watching;
    expect(states).toEqual([true, false]);
  });
});

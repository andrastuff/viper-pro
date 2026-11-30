import { afterEach, describe, expect, it, vi } from "vitest";
import { createViperClient, ViperApiError, type ViperClient } from "@/lib/viper/client";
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

describe("ViperClient SSE network drops & Core-ready auto-resume", () => {
  it("normalizes SSE fetch failures into transient ViperApiError(0, NETWORK) and checks /health/ready", async () => {
    const client = createViperClient({
      baseUrl: "/viper-api",
      getToken: () => "tok",
      fetch: vi.fn(async (url: RequestInfo | URL) => {
        if (String(url).endsWith("/health/ready")) return Response.json({ ready: true });
        throw new TypeError("Failed to fetch");
      }) as unknown as typeof fetch,
    });
    expect(await client.ready()).toBe(true);
    const ac = new AbortController();
    const iter = client.events("r1", undefined, ac.signal);
    await expect(iter.next()).rejects.toMatchObject({ name: "ViperApiError", status: 0, code: "NETWORK" });
  });

  it("auto-resumes once via retry() as soon as Core becomes ready after a send/network failure", async () => {
    vi.useFakeTimers();
    let startCalls = 0;
    let readyCalls = 0;
    const completed: DurableEvent = { eventId: "e2", sequence: 1, runId: "r2", type: "run.completed", payload: { revision: 1 } };
    const api = {
      ready: vi.fn(async () => { readyCalls += 1; return readyCalls >= 2; }),
      createConversation: vi.fn(async () => ({ conversationId: "c-auto", revision: 1, updatedAt: 1, messages: [] })),
      startRun: vi.fn(async () => {
        startCalls += 1;
        if (startCalls <= 6) throw down();
        return { runId: "r2", conversationId: "c-auto", status: "queued" as const, revision: 1 };
      }),
      titleConversation: vi.fn(async () => ({ conversationId: "c-auto", title: "t" })),
      run: vi.fn(async () => ({ runId: "r2", conversationId: "c-auto", status: "completed", revision: 1 })),
      conversation: vi.fn(async () => ({ conversationId: "c-auto", revision: 1, updatedAt: 1, messages: [] })),
      async *events() { yield { cursor: "k1", event: completed }; },
    } as unknown as ViperClient;

    let n = 0;
    const driver = new HttpChatDriver(api, { reconnectDelaysMs: [0], readyPollMs: 10, newId: () => `id${++n}`, streamDelayMs: 0 });
    const sending = driver.send("Halo Core");
    await vi.runAllTimersAsync();
    await sending;

    expect(readyCalls).toBeGreaterThanOrEqual(2);
    expect(driver.getState().status).toBe("completed");
    expect(driver.getState().connection).toBe("online");
    expect(driver.getState().error).toBeNull();
  });

  it("a run the server already accepted is reloaded after an outage, never sent a second time", async () => {
    vi.useFakeTimers();
    let readyCalls = 0;
    const failed: DurableEvent = { eventId: "e1", sequence: 1, runId: "r-acc", type: "run.failed",
      payload: { revision: 3, reason: { code: "CONNECTION_UNAVAILABLE", message: "x" } } };
    const api = {
      ready: vi.fn(async () => { readyCalls += 1; return readyCalls >= 2; }),
      createConversation: vi.fn(async () => ({ conversationId: "c-acc", revision: 1, updatedAt: 1, messages: [] })),
      startRun: vi.fn(async () => ({ runId: "r-acc", conversationId: "c-acc", status: "queued" as const, revision: 1 })),
      titleConversation: vi.fn(async () => ({ conversationId: "c-acc", title: "t" })),
      run: vi.fn(async () => ({ runId: "r-acc", conversationId: "c-acc", status: "failed", revision: 3 })),
      // after the outage the server shows the finished answer and no active run
      conversation: vi.fn(async () => ({ conversationId: "c-acc", revision: 4, updatedAt: 2, messages: [
        { id: "u1", role: "user", content: [{ type: "text", text: "deploy the release" }] },
        { id: "a1", role: "assistant", content: [{ type: "text", text: "Deployed." }] },
      ] })),
      async *events() { yield { cursor: "k1", event: failed }; },
    } as unknown as ViperClient;
    let n = 0;
    const driver = new HttpChatDriver(api, { reconnectDelaysMs: [0], readyPollMs: 10, newId: () => `id${++n}`, streamDelayMs: 0 });
    const sending = driver.send("deploy the release");
    await vi.advanceTimersByTimeAsync(5_000);
    await sending;
    expect(api.startRun).toHaveBeenCalledTimes(1);
    expect(api.conversation).toHaveBeenCalled();
    expect(driver.getState().messages.map((m) => m.text)).toContain("Deployed.");
    expect(driver.getState().error).toBeNull();
  });

  it("stops waiting for Core readiness cleanly when the user clicks stop", async () => {
    vi.useFakeTimers();
    const api = {
      ready: vi.fn(async () => false),
      createConversation: vi.fn(async () => { throw down(); }),
      startRun: vi.fn(),
      titleConversation: vi.fn(),
      run: vi.fn(),
      conversation: vi.fn(),
      events: vi.fn(),
    } as unknown as ViperClient;
    const driver = new HttpChatDriver(api, { reconnectDelaysMs: [0], readyPollMs: 500, newId: () => "id1", streamDelayMs: 0 });
    const sending = driver.send("Halo");
    await vi.advanceTimersByTimeAsync(35_000);
    await sending;
    expect(driver.getState().connection).toBe("reconnecting");
    await driver.stop();
    expect(driver.getState().connection).toBe("online");
  });

  it("clears a stuck network retry error automatically once idle polling reconnects to the backend", async () => {
    vi.useFakeTimers();
    let convCalls = 0;
    const api = {
      ready: vi.fn(async () => false),
      createConversation: vi.fn(),
      startRun: vi.fn(),
      titleConversation: vi.fn(),
      run: vi.fn(),
      conversation: vi.fn(async () => {
        convCalls += 1;
        if (convCalls === 1) throw down();
        return { conversationId: "c-stuck", revision: 1, updatedAt: 1, messages: [] };
      }),
      events: vi.fn(),
    } as unknown as ViperClient;

    const driver = new HttpChatDriver(api, { reconnectDelaysMs: [0], idlePollMs: 50, streamDelayMs: 0 });
    await driver.open("c-stuck");
    expect(driver.getState().error?.kind).toBe("network");

    await vi.advanceTimersByTimeAsync(60);
    expect(convCalls).toBeGreaterThanOrEqual(2);
    expect(driver.getState().error).toBeNull();
    driver.reset();
  });
});

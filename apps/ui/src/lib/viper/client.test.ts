import { describe, expect, it, vi } from "vitest";
import { createViperClient, ViperApiError } from "./client";
import { SseParser } from "./sse";

const sseBody = (text: string) => new Response(new ReadableStream({
  start(controller) {
    const encoder = new TextEncoder();
    for (const chunk of text.match(/[\s\S]{1,7}/g) ?? []) controller.enqueue(encoder.encode(chunk)); // split mid-frame on purpose
    controller.close();
  },
}), { status: 200, headers: { "content-type": "text/event-stream" } });

describe("SSE parser", () => {
  it("handles CRLF/LF, comments, multi-line data and ids", () => {
    const parser = new SseParser();
    const frames = [
      ...parser.feed(": heartbeat\r\nid: c1\r\nevent: run.started\r\ndata: {\"a\":\r\n"),
      ...parser.feed("data: 1}\r\n\r\n: ping\n\nid: c2\ndata: x\n"),
      ...parser.feed("\n"),
    ];
    expect(frames).toEqual([
      { id: "c1", event: "run.started", data: "{\"a\":\n1}" },
      { id: "c2", data: "x" },
    ]);
  });

  it("rejects frames above the byte cap", () => {
    expect(() => new SseParser(10).feed("data: 0123456789\n")).toThrow(/too large/);
  });
});

describe("viper client", () => {
  it("sends the launchpad token as Bearer, JSON bodies and the idempotency key", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ runId: "r1", conversationId: "c1", status: "queued", revision: 1 }, { status: 202 }));
    const client = createViperClient({ baseUrl: "/viper-api/", getToken: () => "tok", fetch: fetchMock });
    await client.startRun("c1", "Halo", "key-1", undefined, { effort: "low", tokenBudget: 10_000_000 });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/viper-api/api/v1/conversations/c1/runs");
    const headers = new Headers(init?.headers);
    expect(headers.get("authorization")).toBe("Bearer tok");
    expect(headers.get("idempotency-key")).toBe("key-1");
    expect(JSON.parse(String(init?.body))).toEqual({ input: { content: [{ type: "text", text: "Halo" }] },
      options: { effort: "low", tokenBudget: 10_000_000 } });
  });

  it("maps API errors and network failures to ViperApiError; omits Authorization when signed out", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ error: { code: "AUTHENTICATION_REQUIRED", message: "authentication required", requestId: "q", retryable: false } }, { status: 401 }));
    const client = createViperClient({ baseUrl: "/viper-api", getToken: () => null, fetch: fetchMock });
    await expect(client.run("r1")).rejects.toMatchObject({ status: 401, code: "AUTHENTICATION_REQUIRED" });
    expect(new Headers(fetchMock.mock.calls[0]![1]?.headers).has("authorization")).toBe(false);
    const offline = createViperClient({ baseUrl: "", getToken: () => "t", fetch: (async () => { throw new TypeError("fetch failed"); }) as typeof fetch });
    const error = await offline.run("r1").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ViperApiError);
    expect(error).toMatchObject({ status: 0, retryable: true });
  });

  it("streams durable events with cursors from a chunked SSE body, resuming with ?cursor=", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => sseBody(
      ": connected\n\n"
      + "id: cur1\nevent: run.started\ndata: {\"eventId\":\"e1\",\"sequence\":1,\"runId\":\"r1\",\"type\":\"run.started\",\"payload\":{\"status\":\"running\",\"revision\":2}}\n\n"
      + "id: cur2\nevent: run.completed\ndata: {\"eventId\":\"e2\",\"sequence\":2,\"runId\":\"r1\",\"type\":\"run.completed\",\"payload\":{\"status\":\"completed\",\"revision\":3}}\n\n"));
    const client = createViperClient({ baseUrl: "/viper-api", getToken: () => "tok", fetch: fetchMock });
    const items = [];
    for await (const item of client.events("r1", "cur0", new AbortController().signal)) items.push(item);
    expect(items[0], "an open marker first, so a paused run still counts as connected").toEqual({ cursor: undefined, open: true });
    const durable = items.slice(1);
    expect(durable).toHaveLength(2);
    expect(durable[0]!.cursor).toBe("cur1");
    expect(fetchMock.mock.calls[0]![0]).toBe("/viper-api/api/v1/runs/r1/events?cursor=cur0");
  });

  it("opts in to progress and discards malformed or cursor-bearing progress frames", async () => {
    const data = JSON.stringify({ schemaVersion: 1, type: "run.progress", runId: "r1", stepId: "s1", occurredAt: 50,
      phase: "tool_call", arguments: "ignored" });
    const fetchMock = vi.fn<typeof fetch>(async () => sseBody(
      `event: run.progress\ndata: broken\n\nid: wrong\nevent: run.progress\ndata: ${data}\n\nevent: run.progress\ndata: ${data}\n\n`));
    const client = createViperClient({ baseUrl: "", getToken: () => null, fetch: fetchMock });
    const items = [];
    for await (const item of client.events("r1", "old", new AbortController().signal)) items.push(item);
    expect(new Headers(fetchMock.mock.calls[0]![1]?.headers).get("x-viper-run-progress")).toBe("1");
    expect(items).toEqual([{ cursor: undefined, open: true }, { cursor: undefined, progress: {
      runId: "r1", stepId: "s1", occurredAt: 50, phase: "tool_call",
    } }]);
  });

  it("serializes multiple image blocks in startRun user input content", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({ runId: "r2", conversationId: "c1", status: "queued", revision: 1 }, { status: 202 }));
    const client = createViperClient({ baseUrl: "/viper-api", getToken: () => "tok", fetch: fetchMock });
    await client.startRun("c1", "Bandingkan dua gambar ini", "key-multi", undefined, {
      images: [
        { data: "aGVsbG8=", mimeType: "image/png", name: "satu.png" },
        { data: "d29ybGQ=", mimeType: "image/jpeg", name: "dua.jpg" },
      ],
    });
    const body = JSON.parse(String(fetchMock.mock.calls[0]![1]?.body));
    expect(body.input.content).toEqual([
      { type: "text", text: "Bandingkan dua gambar ini" },
      { type: "image", source: { kind: "inline", mediaType: "image/png", encoding: "base64", data: "aGVsbG8=" } },
      { type: "image", source: { kind: "inline", mediaType: "image/jpeg", encoding: "base64", data: "d29ybGQ=" } },
    ]);
  });
});

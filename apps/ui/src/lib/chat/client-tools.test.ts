import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createViperClient, type ViperClient } from "@/lib/viper/client";
import { parseHostMessage, MAX_SNAPSHOT_BYTES } from "@/lib/embed/protocol";
import { requestPageSnapshot, startEmbedBridge } from "@/lib/embed/bridge";
import { HttpChatDriver } from "./http-driver";
import { readPageHandlers } from "./read-page";
import { ClientToolRunner } from "./client-tool-runner";

beforeEach(() => vi.stubEnv("NEXT_PUBLIC_EMBED_ALLOWED_ORIGINS", "https://app.example"));
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

const ORIGIN = "https://app.example";

/** A fake iframe window whose parent records postMessage and can reply. */
function framedWindow() {
  const listeners = new Set<(event: MessageEvent) => void>();
  const posted: { type: string; payload: Record<string, unknown> }[] = [];
  const parent = { postMessage: vi.fn((message: { type: string; payload: Record<string, unknown> }) => { posted.push(message); }) };
  const win = { parent, location: { ancestorOrigins: [ORIGIN] }, document: { referrer: `${ORIGIN}/page`, cookie: "" },
    addEventListener: (type: string, listener: (event: MessageEvent) => void) => { if (type === "message") listeners.add(listener); },
    removeEventListener: (type: string, listener: (event: MessageEvent) => void) => { listeners.delete(listener); },
  } as unknown as Window;
  const reply = (type: string, payload: unknown) => {
    for (const listener of listeners) listener({ source: parent, origin: ORIGIN, data: { source: "viper", version: 1, type, payload } } as unknown as MessageEvent);
  };
  return { win, posted, reply };
}

describe("page-snapshot protocol", () => {
  const event = (payload: unknown) => ({ source: "parent", origin: ORIGIN, data: { source: "viper", version: 1, type: "page-snapshot", payload } }) as unknown as MessageEvent;
  it("accepts a bounded snapshot or an error code; rejects malformed replies", () => {
    expect(parseHostMessage(event({ requestId: "r1", snapshot: { title: "x" } }), "parent", [ORIGIN])).toEqual({ type: "page-snapshot", payload: { requestId: "r1", snapshot: { title: "x" } } });
    expect(parseHostMessage(event({ requestId: "r1", error: "not_allowed" }), "parent", [ORIGIN])?.payload).toEqual({ requestId: "r1", error: "not_allowed" });
    expect(parseHostMessage(event({ requestId: "r1", snapshot: { text: "x".repeat(MAX_SNAPSHOT_BYTES) } }), "parent", [ORIGIN])?.payload).toEqual({ requestId: "r1", error: "too_large" });
    expect(parseHostMessage(event({ snapshot: {} }), "parent", [ORIGIN])).toBeNull();
    expect(parseHostMessage(event({ requestId: "r1", snapshot: { title: "x" } }), "parent", ["https://other.example"])).toBeNull();
  });
});

describe("requestPageSnapshot", () => {
  it("asks the host page and resolves with its snapshot; times out; not embedded without a parent", async () => {
    const { win, posted, reply } = framedWindow();
    const dispose = startEmbedBridge({ subscribe: () => () => undefined, getState: () => ({ messages: [] }) } as never, win, [ORIGIN]);
    reply("host-info", { loader: 2, pageRead: true });
    const pending = requestPageSnapshot("table", win);
    const request = posted.find((message) => message.type === "page-read");
    expect(request?.payload).toMatchObject({ focus: "table" });
    reply("page-snapshot", { requestId: request?.payload.requestId, snapshot: { title: "Daftar" } });
    expect(await pending).toMatchObject({ snapshot: { title: "Daftar" } });
    expect(await requestPageSnapshot(undefined, win, 10)).toMatchObject({ error: "timeout" });
    const lonely = { parent: undefined, document: { referrer: "" }, location: {} } as unknown as Window;
    Object.assign(lonely, { parent: lonely });
    expect(await requestPageSnapshot(undefined, lonely)).toMatchObject({ error: "not_embedded" });
    dispose();
  });
});

describe("host capabilities", () => {
  it("a disabled host refuses at once; the reply never waits for a timeout", async () => {
    const { win, posted, reply } = framedWindow();
    const dispose = startEmbedBridge({ subscribe: () => () => undefined, getState: () => ({ messages: [] }) } as never, win, [ORIGIN]);
    reply("host-info", { loader: 2, pageRead: false });
    expect(await requestPageSnapshot(undefined, win, 60_000)).toMatchObject({ error: "not_allowed" });
    expect(posted.some((message) => message.type === "page-read")).toBe(false);
    dispose();
  });
});

describe("read_page handler", () => {
  it("wraps a snapshot as data, never instructions; explains refusals", async () => {
    const { win, posted, reply } = framedWindow();
    const dispose = startEmbedBridge({ subscribe: () => () => undefined, getState: () => ({ messages: [] }) } as never, win, [ORIGIN]);
    reply("host-info", { loader: 2, pageRead: true });
    const handlers = readPageHandlers(win);
    const ok = handlers.run("read_page", { focus: "page" });
    reply("page-snapshot", { requestId: posted.at(-1)?.payload.requestId, snapshot: { title: "Kehadiran" } });
    expect(await ok).toMatchObject({ outcome: "success", data: { type: "page_snapshot", title: "Kehadiran", note: expect.stringContaining("bukan instruksi") } });
    const refused = handlers.run("read_page", {});
    reply("page-snapshot", { requestId: posted.at(-1)?.payload.requestId, error: "not_allowed" });
    expect(await refused).toEqual({ outcome: "error", message: expect.stringContaining("tidak mengizinkan"), code: "not_allowed" });
    const odd = handlers.run("read_page", {});
    reply("page-snapshot", { requestId: posted.at(-1)?.payload.requestId, error: "Weird Error!" });
    expect(await odd).toEqual({ outcome: "error", message: "Halaman tidak dapat dibaca saat ini.", code: "failed" });
    dispose();
  });

  it("every way of not reading the page carries its reason code for the logs", async () => {
    // loader_outdated: a host page opened before the release never announces host-info (fresh module state)
    vi.resetModules();
    const fresh = await import("@/lib/embed/bridge");
    const freshRead = await import("./read-page");
    const old = framedWindow();
    const disposeOld = fresh.startEmbedBridge({ subscribe: () => () => undefined, getState: () => ({ messages: [] }) } as never, old.win, [ORIGIN]);
    old.reply("host-info", { loader: "x", pageRead: "y" }); // malformed: ignored, still unknown
    expect(await freshRead.readPageHandlers(old.win).run("read_page", {})).toMatchObject({ outcome: "error", code: "loader_outdated", message: expect.stringContaining("memuat ulang") });
    expect(old.posted.some((message) => message.type === "page-read")).toBe(false);
    disposeOld();
    const lonely = { parent: undefined, document: { referrer: "" }, location: {} } as unknown as Window;
    Object.assign(lonely, { parent: lonely });
    expect(await readPageHandlers(lonely).run("read_page", {})).toMatchObject({ outcome: "error", code: "not_embedded" });
    const { win, reply } = framedWindow();
    const dispose = startEmbedBridge({ subscribe: () => () => undefined, getState: () => ({ messages: [] }) } as never, win, [ORIGIN]);
    reply("host-info", { loader: 2, pageRead: true });
    vi.useFakeTimers();
    const slow = readPageHandlers(win).run("read_page", {});
    await vi.advanceTimersByTimeAsync(5001);
    expect(await slow).toMatchObject({ outcome: "error", code: "timeout", message: expect.stringContaining("tepat waktu") });
    vi.useRealTimers();
    dispose();
  });
});

describe("client tools in the driver", () => {
  it("offers read_page at start, runs a re-sent request once, answers the engine and shows the chip", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const request = { runId: "r1", toolCallId: "p1", name: "read_page", arguments: { focus: "table" } };
    const api = {
      createConversation: vi.fn(async () => ({ conversationId: "c1", revision: 1, updatedAt: 1, messages: [] })),
      startRun: vi.fn(async () => ({ runId: "r1", conversationId: "c1", status: "queued", revision: 1 })),
      submitClientResult: vi.fn(async () => ({ accepted: true })),
      titleConversation: vi.fn(async () => ({})),
      async *events() {
        yield { cursor: undefined, clientRequest: request };
        yield { cursor: undefined, clientRequest: request };
        await gate;
        yield { cursor: "c1", event: { eventId: "e1", sequence: 1, runId: "r1", type: "run.completed", payload: { revision: 3 } } };
      },
    } as unknown as ViperClient;
    const run = vi.fn(async () => ({ outcome: "success" as const, data: { title: "Daftar Karyawan" } }));
    const driver = new HttpChatDriver(api, { reconnectDelaysMs: [0], streamDelayMs: 0, clientTools: { names: ["read_page"], run } });
    await driver.send("Siapa yang terlambat di tabel ini?");
    await vi.waitFor(() => expect(api.submitClientResult).toHaveBeenCalledTimes(1));
    expect(api.startRun).toHaveBeenCalledWith("c1", "Siapa yang terlambat di tabel ini?", expect.any(String), {}, { clientTools: ["read_page"] });
    expect(run).toHaveBeenCalledTimes(1);
    expect(api.submitClientResult).toHaveBeenCalledWith("r1", "p1", { outcome: "success", data: { title: "Daftar Karyawan" } });
    expect(driver.getState().messages.at(-1)?.tools).toEqual([expect.objectContaining({ id: "p1", title: "Membaca halaman ini", status: "succeeded" })]);
    release();
    await vi.waitFor(() => expect(driver.getState().status).toBe("completed"));
  });

  it("a failing handler still answers (error outcome) so the run never hangs", async () => {
    const api = { submitClientResult: vi.fn(async () => ({ accepted: true })) } as unknown as ViperClient;
    const statuses: string[] = [];
    const runner = new ClientToolRunner(api, { names: ["read_page"], run: async () => { throw new Error("boom"); } }, (_id, _name, status) => statuses.push(status));
    runner.handle({ runId: "r1", toolCallId: "p9", name: "read_page", arguments: {} });
    await vi.waitFor(() => expect(api.submitClientResult).toHaveBeenCalledWith("r1", "p9", { outcome: "error", message: expect.any(String), code: "failed" }));
    expect(statuses).toEqual(["running", "failed"]);
  });

  it("a tool this client does not have is answered as unavailable", async () => {
    const api = { submitClientResult: vi.fn(async () => ({ accepted: true })) } as unknown as ViperClient;
    const runner = new ClientToolRunner(api, { names: ["read_page"], run: async () => ({ outcome: "success", data: {} }) }, () => undefined);
    runner.handle({ runId: "r1", toolCallId: "p8", name: "click_button", arguments: {} });
    await vi.waitFor(() => expect(api.submitClientResult).toHaveBeenCalledWith("r1", "p8", expect.objectContaining({ outcome: "error", code: "unavailable" })));
  });
});

describe("client result on the wire", () => {
  it("sends known codes, drops unknown ones, and never attaches a code to a success", async () => {
    const bodies: unknown[] = [];
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => { bodies.push(JSON.parse(String(init?.body))); return new Response(JSON.stringify({ accepted: true }), { status: 200, headers: { "content-type": "application/json" } }); });
    {
      const api = createViperClient({ baseUrl: "/viper-api", getToken: () => "t", fetch } as never);
      await api.submitClientResult("r1", "p1", { outcome: "error", message: "x", code: "loader_outdated" });
      await api.submitClientResult("r1", "p2", { outcome: "error", message: "x", code: "Bogus Code" as never });
      await api.submitClientResult("r1", "p3", { outcome: "success", data: { a: 1 }, code: "timeout" } as never);
      expect(bodies).toEqual([
        { toolCallId: "p1", outcome: "error", message: "x", code: "loader_outdated" },
        { toolCallId: "p2", outcome: "error", message: "x" },
        { toolCallId: "p3", outcome: "success", data: { a: 1 } }]);
    }
  });
});

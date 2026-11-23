import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultDriver } from "./use-chat";
import { currentPageContext, startEmbedBridge } from "@/lib/embed/bridge";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("default app page-context policy", () => {
  it.each(["Halo", "Jelaskan halaman ini"])("sends only the user message for %s, even with context available", async text => {
    const listeners = new Set<(event: MessageEvent) => void>();
    const parent = { postMessage: vi.fn() };
    const win = { parent, document: { referrer: "", cookie: "" },
      addEventListener: (type: string, listener: (event: MessageEvent) => void) => { if (type === "message") listeners.add(listener); },
      removeEventListener: (type: string, listener: (event: MessageEvent) => void) => { if (type === "message") listeners.delete(listener); },
    } as unknown as Window;
    vi.stubEnv("NEXT_PUBLIC_VIPER_DRIVER", "http");
    const requests: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/events")) return new Response('data: {"sequence":1,"runId":"r","type":"run.completed","payload":{}}\n\n',
        { headers: { "content-type": "text/event-stream" } });
      if (url.endsWith("/runs")) {
        requests.push(JSON.parse(String(init?.body)));
        return Response.json({ conversationId: "c", runId: "r", status: "queued", revision: 1 });
      }
      return Response.json({ conversationId: "c", revision: 1, messages: [] });
    }));
    const driver = createDefaultDriver();
    const dispose = startEmbedBridge(driver, win, ["https://app.example"]);
    for (const listener of listeners) listener({ source: parent, origin: "https://app.example",
      data: { source: "viper", version: 1, type: "context", payload: { page: "employee", recordId: "fixture-record" } },
    } as unknown as MessageEvent);
    expect(currentPageContext()).toMatchObject({ recordId: "fixture-record" });
    try {
      await driver.send(text);
      expect(requests).toEqual([{ input: { content: [{ type: "text", text }] } }]);
      await vi.waitFor(() => expect(driver.getState().status).toBe("completed"));
    } finally { dispose(); driver.reset(); }
  });
});

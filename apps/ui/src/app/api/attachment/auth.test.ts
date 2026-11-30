import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { authorizeAttachment, clearAttachmentAuthCache } from "./auth";

const COOKIE = "viper_session";

function request(method: "GET" | "POST", headers: Record<string, string> = {}) {
  return new NextRequest("http://localhost:3100/api/attachment?path=input/a.png", { method, headers: { host: "localhost:3100", ...headers } });
}

function stubCore(validToken: string) {
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    const auth = new Headers(init?.headers).get("authorization");
    return new Response("{}", { status: auth === `Bearer ${validToken}` ? 200 : 401 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); clearAttachmentAuthCache(); });

describe("attachment auth (Viper Pro accounts)", () => {
  it("rejects no session and a made-up cookie; accepts a session core confirms, cached for thumbnails", async () => {
    vi.stubEnv("STANDALONE_AUTH", "true");
    const core = stubCore("real-session");
    expect(await authorizeAttachment(request("GET"), false)).toEqual({ ok: false, status: 401 });
    expect(await authorizeAttachment(request("GET", { cookie: `${COOKIE}=x` }), false)).toEqual({ ok: false, status: 401 });
    expect(await authorizeAttachment(request("GET", { cookie: `${COOKIE}=real-session` }), false)).toEqual({ ok: true });
    const calls = core.mock.calls.length;
    for (let i = 0; i < 5; i++) await authorizeAttachment(request("GET", { cookie: `${COOKIE}=real-session` }), false);
    expect(core.mock.calls.length).toBe(calls);
  });

  it("uploads need this origin as well as a valid session; an API token (vpt_) may upload from scripts", async () => {
    vi.stubEnv("STANDALONE_AUTH", "true");
    stubCore("vpt_script");
    expect(await authorizeAttachment(request("POST", { cookie: `${COOKIE}=vpt_script`, origin: "https://evil.example" }), true)).toEqual({ ok: false, status: 403 });
    expect(await authorizeAttachment(request("POST", { cookie: `${COOKIE}=vpt_script` }), true)).toEqual({ ok: false, status: 403 });
    expect(await authorizeAttachment(request("POST", { cookie: `${COOKIE}=vpt_script`, origin: "http://localhost:3100" }), true)).toEqual({ ok: true });
    expect(await authorizeAttachment(request("POST", { authorization: "Bearer vpt_script" }), true)).toEqual({ ok: true });
  });

  it("an unreachable core answers 503 instead of letting the request through", async () => {
    vi.stubEnv("STANDALONE_AUTH", "true");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNREFUSED"); }));
    expect(await authorizeAttachment(request("GET", { cookie: `${COOKIE}=s` }), false)).toEqual({ ok: false, status: 503 });
  });
});

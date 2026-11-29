import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requireWorkspaceAccess, resetSessionCache } from "./route-guard";

const req = (method: string, headers: Record<string, string> = {}) =>
  new Request("http://localhost:3100/api/workspace/terminal", { method, headers: { host: "localhost:3100", ...headers } });
const core = (status: number) => vi.fn(async () => new Response("{}", { status }));
const body = async (r: Response | null) => (r ? ((await r.json()) as { code: string }).code : null);

beforeEach(() => { resetSessionCache(); vi.stubEnv("STANDALONE_AUTH", "true"); });
afterEach(() => vi.unstubAllEnvs());

describe("requireWorkspaceAccess (Viper Pro accounts)", () => {
  it("refuses a request without any session", async () => {
    const fetcher = core(200);
    const r = await requireWorkspaceAccess(req("GET"), fetcher as unknown as typeof fetch);
    expect(r?.status).toBe(401); expect(await body(r)).toBe("AUTHENTICATION_REQUIRED");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("refuses a forged cookie that core does not know, and lets a valid session through", async () => {
    const bad = await requireWorkspaceAccess(req("GET", { cookie: "viper_session=forged" }), core(401) as unknown as typeof fetch);
    expect(bad?.status).toBe(401);
    const fetcher = core(200);
    expect(await requireWorkspaceAccess(req("GET", { cookie: "other=1; viper_session=good" }), fetcher as unknown as typeof fetch)).toBeNull();
    expect(fetcher).toHaveBeenCalledWith("http://127.0.0.1:4300/api/pro/auth/me", expect.objectContaining({ headers: { Authorization: "Bearer good" } }));
  });

  it("remembers a verified session briefly instead of asking core on every keystroke", async () => {
    const fetcher = core(200);
    for (let i = 0; i < 3; i++) await requireWorkspaceAccess(req("GET", { cookie: "viper_session=tok" }), fetcher as unknown as typeof fetch);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("accepts an API token header, and says 503 (not 'signed in') when core is down", async () => {
    expect(await requireWorkspaceAccess(req("GET", { authorization: "Bearer vpt_abc" }), core(200) as unknown as typeof fetch)).toBeNull();
    resetSessionCache();
    const down = await requireWorkspaceAccess(req("GET", { cookie: "viper_session=x" }), (async () => { throw new Error("ECONNREFUSED"); }) as unknown as typeof fetch);
    expect(down?.status).toBe(503);
    const jsonDown = await requireWorkspaceAccess(req("GET", { cookie: "viper_session=y" }), core(500) as unknown as typeof fetch);
    expect(jsonDown?.status).toBe(503);
  });

  it("refuses a state-changing request from another origin or without Origin, even with a valid session", async () => {
    const fetcher = core(200) as unknown as typeof fetch;
    const cookie = { cookie: "viper_session=good" };
    expect((await requireWorkspaceAccess(req("POST", { ...cookie, origin: "https://evil.example" }), fetcher))?.status).toBe(403);
    expect((await requireWorkspaceAccess(req("POST", cookie), fetcher))?.status).toBe(403);
    expect(await requireWorkspaceAccess(req("POST", { ...cookie, origin: "http://localhost:3100" }), fetcher)).toBeNull();
  });
});

describe("requireWorkspaceAccess (no accounts / launchpad)", () => {
  beforeEach(() => vi.stubEnv("STANDALONE_AUTH", "false"));

  it("allows only this computer", async () => {
    expect(await requireWorkspaceAccess(req("GET"))).toBeNull();
    const remote = await requireWorkspaceAccess(req("GET", { host: "viper.example.com" }));
    expect(remote?.status).toBe(403); expect(await body(remote)).toBe("LOCAL_ONLY");
    const forwarded = await requireWorkspaceAccess(req("GET", { "x-forwarded-for": "203.0.113.9" }));
    expect(forwarded?.status).toBe(403);
  });

  it("still requires the same origin for writes", async () => {
    expect((await requireWorkspaceAccess(req("POST")))?.status).toBe(403);
    expect(await requireWorkspaceAccess(req("POST", { origin: "http://localhost:3100" }))).toBeNull();
  });
});

import { requireAccountSession } from "./route-guard";
describe("requireAccountSession (attachments, document previews)", () => {
  it("verifies the session with Viper Pro accounts, and leaves hosted deployments unchanged", async () => {
    vi.stubEnv("STANDALONE_AUTH", "true");
    expect((await requireAccountSession(req("GET")))?.status).toBe(401);
    expect((await requireAccountSession(req("GET", { cookie: "viper_session=forged" }), core(401) as unknown as typeof fetch))?.status).toBe(401);
    expect(await requireAccountSession(req("GET", { cookie: "viper_session=good" }), core(200) as unknown as typeof fetch)).toBeNull();
    expect((await requireAccountSession(req("POST", { cookie: "viper_session=good", origin: "https://evil.example" }), core(200) as unknown as typeof fetch))?.status).toBe(403);
    vi.stubEnv("STANDALONE_AUTH", "false");
    expect(await requireAccountSession(req("GET", { host: "viper.example.com" }))).toBeNull(); // remote visitors still served
  });
});

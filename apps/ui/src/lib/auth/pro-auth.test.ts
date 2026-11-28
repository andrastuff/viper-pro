import { afterEach, describe, expect, it, vi } from "vitest";
import { clearSession, completeOnboarding, fetchOnboarding, fetchSetupStatus, safeNext, saveModel, signIn, storeSession, submitSetup,
  takeCodeFromHash, toAuthResult } from "./pro-auth";
import { resetSetupCheck, setupBounceRecent, setupNeeded, setupStatus, SETUP_REDIRECT_COOKIE } from "./setup-check";
import { isAlwaysAllowEnabled, updatePrefs } from "@/lib/prefs";

const reply = (status: number, body: unknown) => vi.fn<typeof fetch>(async () => Response.json(body, { status }));
const down = (async () => { throw new TypeError("down"); }) as typeof fetch;

describe("viper-pro auth client (PLAN-AUTH-ONBOARDING P2)", () => {
  afterEach(() => { clearSession(); resetSetupCheck(); });

  it("maps core responses: token + account on success, stable code + retry-after on failure, UNREACHABLE when down", async () => {
    const account = { email: "a@b.io", displayName: "A", role: "owner", onboarded: false };
    expect(toAuthResult(200, { token: "vps_x", expiresAt: null, account })).toEqual({ ok: true, token: "vps_x", expiresAt: null, account });
    expect(toAuthResult(429, { error: { code: "TOO_MANY_ATTEMPTS", message: "m", retryAfterSeconds: 60 } }))
      .toEqual({ ok: false, code: "TOO_MANY_ATTEMPTS", message: "m", retryAfterSeconds: 60 });
    const login = reply(401, { error: { code: "INVALID_LOGIN", message: "Wrong" } });
    expect(await signIn("a@b.io", "x", login)).toMatchObject({ ok: false, code: "INVALID_LOGIN" });
    expect(JSON.parse(String(login.mock.calls[0]![1]!.body))).toEqual({ email: "a@b.io", password: "x" });
    expect(await submitSetup({ email: "a@b.io", password: "p" }, down)).toMatchObject({ ok: false, code: "UNREACHABLE" });
    expect(await fetchSetupStatus(down)).toBeNull();
  });

  it("onboarding calls carry the session as a Bearer token", async () => {
    const fetcher = reply(200, { step: "profile" });
    expect(await saveModel("vps_t", { provider: "anthropic", model: "m" }, fetcher)).toEqual({ ok: true, data: { step: "profile" } });
    await completeOnboarding("vps_t", "Ardi", "2026-11-23", fetcher); await fetchOnboarding("vps_t", fetcher);
    for (const [, init] of fetcher.mock.calls) expect(new Headers(init?.headers).get("authorization")).toBe("Bearer vps_t");
    expect(await fetchOnboarding("x", reply(401, { error: { code: "AUTHENTICATION_REQUIRED", message: "" } }))).toMatchObject({ ok: false, code: "AUTHENTICATION_REQUIRED" });
  });

  it("never keeps the session where scripts can read it, takes the launcher code from the fragment, allows only relative next", async () => {
    storeSession("vps_abc", new Date(Date.now() + 3_600_000).toISOString());
    expect(document.cookie).not.toContain("vps_abc"); // the Next server set the HttpOnly cookie
    document.cookie = "APP_TOKEN=vps_old; path=/"; clearSession(); expect(document.cookie).not.toContain("vps_old");
    const login = reply(200, { token: "session", expiresAt: null });
    expect(await signIn("a@b.io", "x", login)).toMatchObject({ ok: true, token: "session" });
    expect(login.mock.calls[0]![0]).toBe("/api/auth/login");
    window.history.replaceState(null, "", "/setup#code=ABCD-EFGH");
    expect(takeCodeFromHash()).toBe("ABCD-EFGH"); expect(window.location.hash).toBe("");
    expect(safeNext("/chat/c1")).toBe("/chat/c1");
    for (const bad of [null, "https://evil.example", "//evil.example", "javascript:alert(1)"]) expect(safeNext(bad)).toBe("/chat");
  });

  it("resets automatic approval when a new account signs in", async () => {
    updatePrefs({ approvalMode: "always_allow" });
    expect(await signIn("member@example.test", "x", reply(200, { token: "session", expiresAt: null }))).toMatchObject({ ok: true });
    expect(isAlwaysAllowEnabled()).toBe(false);
  });

  it("a /chat -> /setup bounce is allowed once per window, so disagreeing servers cannot loop the browser", () => {
    const now = Date.now();
    expect(setupBounceRecent(undefined, now)).toBe(false);
    expect(setupBounceRecent(String(now - 2_000), now)).toBe(true);
    // Outside the window the visitor gets a fresh redirect (a real first run still reaches the wizard).
    expect(setupBounceRecent(String(now - 11_000), now)).toBe(false);
    // Garbage, empty and clock-skewed stamps never suppress the redirect.
    for (const value of ["", "abc", "0", "-5", String(now + 60_000)]) expect(setupBounceRecent(value, now)).toBe(false);
    expect(SETUP_REDIRECT_COOKIE).toBe("viper_setup_bounce");
  });

  it("server-side setup check: caches 'done' for good, re-asks while setup is needed, unknown when core is down", async () => {
    let now = 0; const clock = () => now;
    const needed = reply(200, { needsSetup: true });
    expect(await setupNeeded(needed, clock)).toBe(true); expect(await setupNeeded(needed, clock)).toBe(true);
    expect(needed).toHaveBeenCalledTimes(1);
    now += 5_000; expect(await setupNeeded(reply(200, { needsSetup: false }), clock)).toBe(false);
    expect(await setupNeeded(reply(200, { needsSetup: true }), clock)).toBe(false);
    resetSetupCheck(); expect(await setupNeeded(down, clock)).toBeUndefined();
  });

  it("one shared answer carries the whole status, so the wizard and the guard cannot disagree", async () => {
    expect(await setupStatus(reply(503, {}), () => 0)).toBeUndefined(); // unknown, never "no setup needed"
    const status = reply(200, { needsSetup: true, phase: "account", codeRequired: true });
    expect(await setupStatus(status, () => 0)).toEqual({ needsSetup: true, phase: "account", codeRequired: true });
    // The same cached object answers the boolean question: that is what removes the /chat <-> /setup ping-pong.
    expect(await setupNeeded(status, () => 1_000)).toBe(true);
    expect(status).toHaveBeenCalledTimes(1);
    // An unknown phase is dropped rather than passed on as a bogus value (fresh answer: the `true` above is cached).
    resetSetupCheck();
    expect(await setupStatus(reply(200, { needsSetup: true, phase: "weird" }), () => 0)).toEqual({ needsSetup: true, codeRequired: false });
  });

  it("the browser asks the Next server, not core, so both sides read the same module", async () => {
    const fetcher = reply(200, { needsSetup: true, phase: "continue" });
    expect(await fetchSetupStatus(fetcher)).toEqual({ needsSetup: true, phase: "continue" });
    expect(fetcher.mock.calls[0]![0]).toBe("/api/setup-status");
  });
});

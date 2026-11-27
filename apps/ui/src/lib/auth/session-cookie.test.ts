import { describe, expect, it } from "vitest";
import { DEFAULT_SESSION_SECONDS, remoteVisitor, sameOrigin, sessionMaxAge, visitorAddress } from "./session-cookie";

const headers = (values: Record<string, string>) => new Headers(values);

describe("visitor behind the UI server", () => {
  it("a browser on this machine is local (Next adds X-Forwarded-For 127.0.0.1 itself)", () => {
    expect(remoteVisitor(headers({ host: "localhost:3100", "x-forwarded-for": "127.0.0.1" }))).toBe(false);
    expect(remoteVisitor(headers({ host: "127.0.0.1:3100", "x-forwarded-for": "::1" }))).toBe(false);
    expect(remoteVisitor(headers({ host: "[::1]:3100" }))).toBe(false);
  });

  it("a domain or a reverse proxy makes it remote, and a forged loopback at the start of the chain does not help", () => {
    expect(remoteVisitor(headers({ host: "viper.example.com", "x-forwarded-for": "127.0.0.1" }))).toBe(true);
    expect(remoteVisitor(headers({ host: "localhost:3100", "x-forwarded-for": "127.0.0.1, 203.0.113.9" }))).toBe(true);
    expect(remoteVisitor(headers({ host: "localhost:3100", "x-real-ip": "198.51.100.4" }))).toBe(true);
    expect(remoteVisitor(headers({ host: "127.0.0.1:3100", "x-forwarded-host": "viper.example.com" }))).toBe(true);
  });

  it("uses the address the nearest proxy saw for the login limit; Origin must match the host", () => {
    expect(visitorAddress(headers({ "x-forwarded-for": "10.0.0.1, 203.0.113.9" }))).toBe("203.0.113.9");
    expect(visitorAddress(headers({}))).toBeUndefined();
    const request = (origin: string) => ({ url: "http://127.0.0.1:3100/api/auth/login", headers: headers({ origin, host: "viper.example.com" }) });
    expect(sameOrigin(request("https://viper.example.com"))).toBe(true);
    expect(sameOrigin(request("https://evil.example"))).toBe(false);
  });
});

describe("session cookie lifetime", () => {
  const now = Date.parse("2026-11-27T10:00:00Z");

  it("uses the expiry core sent, when it is usable", () => {
    expect(sessionMaxAge("2026-11-27T11:00:00Z", now)).toBe(3_600);
  });

  it("never produces Max-Age=0 or NaN, which silently dropped the session after a successful sign-in", () => {
    // These three used to become Math.max(0, NaN) = NaN or 0: the browser stored nothing, the route guard bounced
    // /chat -> /login -> /chat, and after signing in again the cycle repeated.
    for (const unusable of [null, undefined, "not-a-date", "", "2026-11-27T09:00:00Z"]) {
      const age = sessionMaxAge(unusable, now);
      expect(Number.isFinite(age)).toBe(true);
      expect(age).toBe(DEFAULT_SESSION_SECONDS);
    }
  });

  it("keeps a barely future expiry as-is instead of rounding it away", () => {
    expect(sessionMaxAge("2026-11-27T10:00:00.500Z", now)).toBe(DEFAULT_SESSION_SECONDS); // < 1 s rounds to 0 -> fallback
    expect(sessionMaxAge("2026-11-27T10:00:05Z", now)).toBe(5);
  });
});

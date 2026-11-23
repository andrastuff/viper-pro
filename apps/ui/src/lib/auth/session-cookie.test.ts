import { describe, expect, it } from "vitest";
import { remoteVisitor, sameOrigin, visitorAddress } from "./session-cookie";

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

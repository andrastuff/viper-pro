import { describe, expect, it } from "vitest";
import { frameAncestors, LOADER_CACHE_CONTROL, securityHeaders } from "./security-headers";

const header = (rules: ReturnType<typeof securityHeaders>, source: string, key: string) =>
  rules.find((rule) => rule.source === source)?.headers.find((h) => h.key === key)?.value;

describe("embed security headers (U3-04)", () => {
  it("only /embed can be framed, and only by allowed host apps", () => {
    const rules = securityHeaders("http://localhost:3003, https://workspace.duluin.com");
    expect(header(rules, "/embed", "Content-Security-Policy")).toBe("frame-ancestors 'self' http://localhost:3003 https://workspace.duluin.com");
    expect(header(rules, "/embed", "X-Frame-Options")).toBeUndefined();
    const other = rules.find((rule) => rule.source !== "/embed")!;
    expect(other.headers).toEqual(expect.arrayContaining([
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'" }, { key: "X-Frame-Options", value: "DENY" }]));
  });

  it("the catch-all pattern excludes /embed but covers /chat, / and /embed-demo.html", () => {
    const pattern = new RegExp(`^${securityHeaders(undefined)[0]!.source.replace("/(", "/(")}$`);
    expect(pattern.test("/chat")).toBe(true);
    expect(pattern.test("/")).toBe(true);
    expect(pattern.test("/chat/abc")).toBe(true);
    expect(pattern.test("/embed-demo.html")).toBe(true);
    expect(pattern.test("/embed")).toBe(false);
  });

  it("drops anything that is not an exact http(s) origin", () => {
    expect(frameAncestors("https://a.com/, *, https://b.com/path, javascript:alert(1), http://localhost:3003")).toEqual(["https://a.com", "http://localhost:3003"]);
    expect(securityHeaders("")[1]!.headers.find((h) => h.key === "Content-Security-Policy")?.value).toBe("frame-ancestors 'self'");
  });

  it("the loader revalidates on every use, so a release reaches host pages at once", () => {
    const rules = securityHeaders("https://workspace.duluin.com");
    expect(header(rules, "/embed/:path+", "Cache-Control")).toBe(LOADER_CACHE_CONTROL);
    expect(LOADER_CACHE_CONTROL).toMatch(/max-age=0/);
    expect(LOADER_CACHE_CONTROL).toMatch(/must-revalidate/);
    expect(header(rules, "/embed/:path+", "X-Content-Type-Options")).toBe("nosniff");
    // the loader is a script, never framed content: no frame-ancestors rule that could clash with the panel's
    expect(header(rules, "/embed/:path+", "Content-Security-Policy")).toBeUndefined();
    expect(header(rules, "/embed", "Cache-Control")).toBeUndefined();
  });
});

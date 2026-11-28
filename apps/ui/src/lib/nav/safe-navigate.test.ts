import { describe, expect, it, vi } from "vitest";
import { POST as reportHealth } from "@/app/api/health/route";
import { NAV_BURST_THRESHOLD, NAV_LOOP_WINDOW_MS, clearNavLedger, recentlyNavigatedTo, safeNavigate, type NavDeps, type NavLoopEvent } from "./safe-navigate";

/** In-memory stand-in for sessionStorage + location, so the ledger logic is testable without a browser. */
function deps(now: { at: number }, origin = "http://localhost:3100") {
  const store = new Map<string, string>();
  const assign = vi.fn();
  const replace = vi.fn();
  const deps: NavDeps = {
    read: (key) => store.get(key) ?? null,
    write: (key, value) => { store.set(key, value); },
    now: () => now.at,
    assign: (url, mode) => { (mode === "replace" ? replace : assign)(url); },
    origin,
  };
  return { deps, store, assign, replace };
}

describe("navigation loop breaker", () => {
  it("navigates once, then refuses the same destination inside the window", () => {
    const now = { at: 1_000 };
    const { deps: nav, assign } = deps(now);
    expect(safeNavigate("/login?reason=expired&next=%2Fchat", nav)).toEqual({ kind: "navigated", to: "/login?reason=expired&next=%2Fchat" });
    expect(assign).toHaveBeenCalledTimes(1);

    now.at += 1_000; // the browser is back on the same page and asks again
    expect(safeNavigate("/login?reason=expired&next=%2Fchat", nav)).toEqual({ kind: "blocked", to: "/login?reason=expired&next=%2Fchat" });
    expect(assign).toHaveBeenCalledTimes(1); // no second navigation: the loop is broken
  });

  it("allows the same destination again after the window (a deliberate reload keeps working)", () => {
    const now = { at: 1_000 };
    const { deps: nav, assign } = deps(now);
    safeNavigate("/chat", nav);
    now.at += NAV_LOOP_WINDOW_MS;
    expect(safeNavigate("/chat", nav).kind).toBe("navigated");
    expect(assign).toHaveBeenCalledTimes(2);
  });

  it("treats a different destination as progress, so /setup -> /login -> /chat is not blocked", () => {
    const now = { at: 1_000 };
    const { deps: nav, assign } = deps(now);
    expect(safeNavigate("/setup", nav).kind).toBe("navigated");
    now.at += 200;
    expect(safeNavigate("/login?next=%2Fsetup", nav).kind).toBe("navigated");
    now.at += 200;
    expect(safeNavigate("/chat", nav).kind).toBe("navigated");
    expect(assign).toHaveBeenCalledTimes(3);
  });

  it("refuses another origin, malformed input and non-path targets", () => {
    const now = { at: 1_000 };
    const { deps: nav, assign } = deps(now);
    for (const bad of ["https://evil.example/chat", "//evil.example/chat"]) expect(safeNavigate(bad, nav)).toEqual({ kind: "invalid" });
    expect(assign).not.toHaveBeenCalled();
  });

  it("keeps the query string distinct and survives a broken ledger", () => {
    const now = { at: 1_000 };
    const { deps: nav, store, assign } = deps(now);
    safeNavigate("/login?next=%2Fchat", nav);
    expect(safeNavigate("/login?next=%2Fsetup", nav).kind).toBe("navigated");
    expect(assign).toHaveBeenCalledTimes(2);
    store.set("viper:nav-ledger", "not json");
    expect(safeNavigate("/chat", nav).kind).toBe("navigated"); // a corrupt ledger never breaks navigation
    expect(assign).toHaveBeenCalledTimes(3);
  });

  it("uses replace when asked and clears the ledger after a successful sign-in", () => {
    const now = { at: 1_000 };
    const { deps: nav, replace, assign } = deps(now);
    expect(safeNavigate("/chat", nav, "replace").kind).toBe("navigated");
    expect(replace).toHaveBeenCalledWith("/chat");
    expect(assign).not.toHaveBeenCalled();
    expect(recentlyNavigatedTo("/chat", nav)).toBe(true);
    clearNavLedger(nav);
    expect(recentlyNavigatedTo("/chat", nav)).toBe(false);
    expect(safeNavigate("/chat", nav).kind).toBe("navigated");
  });

  it("does not let a clock-skewed future entry block navigation forever", () => {
    const now = { at: 1_000 };
    const { deps: nav, store } = deps(now);
    store.set("viper:nav-ledger", JSON.stringify([{ to: "/chat", at: 9_999_999 }]));
    now.at += NAV_LOOP_WINDOW_MS;
    expect(safeNavigate("/chat", nav).kind).toBe("navigated");
  });

  it("reports a blocked loop or >5 hops/min once per window without leaking query params", () => {
    const now = { at: 1_000 };
    const reports: NavLoopEvent[] = [];
    const { deps: base } = deps(now);
    const nav: NavDeps = { ...base, pathname: "/chat", report: (event) => reports.push(event) };

    safeNavigate("/login?reason=expired", nav, "assign", "HTTP_401");
    safeNavigate("/login?reason=expired", nav, "assign", "HTTP_401");
    safeNavigate("/login?reason=expired", nav, "assign", "HTTP_401");
    expect(reports).toEqual([{ kind: "blocked", from: "/chat", to: "/login?reason=expired", count: 1, code: "HTTP_401" }]);

    // Burst (>5 hops in 60s) also reports once after the cooldown window.
    now.at += 70_000;
    for (let i = 0; i <= NAV_BURST_THRESHOLD; i += 1) {
      now.at += 100;
      safeNavigate(`/step-${i}`, nav);
    }
    expect(reports).toHaveLength(2);
    expect(reports[1]).toMatchObject({ kind: "burst", from: "/chat", to: `/step-${NAV_BURST_THRESHOLD}` });
  });

  it("health POST strips query strings and rejects malformed loop reports", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const ok = await reportHealth(new Request("http://localhost:3100/api/health", {
      method: "POST",
      body: JSON.stringify({ kind: "blocked", from: "/chat?token=secret", to: "/login?next=%2Fchat", count: 3, code: "401" }),
    }));
    expect(ok.status).toBe(204);
    expect(warn).toHaveBeenCalledWith("[viper-ui:nav-loop]", JSON.stringify({ kind: "blocked", from: "/chat", to: "/login", count: 3, code: "401" }));
    const bad = await reportHealth(new Request("http://localhost:3100/api/health", { method: "POST", body: JSON.stringify({ kind: "other", to: "https://evil" }) }));
    expect(bad.status).toBe(400);
    warn.mockRestore();
  });
});
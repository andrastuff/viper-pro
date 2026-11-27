import { describe, expect, it, vi } from "vitest";
import { NAV_LOOP_WINDOW_MS, clearNavLedger, recentlyNavigatedTo, safeNavigate, type NavDeps } from "./safe-navigate";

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
});
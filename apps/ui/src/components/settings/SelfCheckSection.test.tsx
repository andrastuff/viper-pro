import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n";
import { SelfCheckSection } from "./SelfCheckSection";

const anomalies = [
  { id: "a1", runId: "run-aaaa1111", kind: "token_leak", severity: "warn", summary: "Cache prompt ditulis ulang 119 ribu token", at: "2026-11-30T04:05:00Z", notifiedAt: "2026-11-30T04:08:00Z" },
  { id: "a2", runId: "run-bbbb2222", kind: "model_error", severity: "critical", summary: "Model menolak autentikasi", at: "2026-11-30T03:44:00Z" },
  { id: "a3", runId: "run-cccc3333", kind: "loop", severity: "warn", summary: "store.ts dibaca 6x", at: "2026-11-29T19:00:00Z", resolvedAt: "2026-11-30T01:00:00Z" },
];

function stubFetch() {
  const calls: { url: string; method: string }[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, method: init?.method ?? "GET" });
    const body = (init?.method ?? "GET") === "GET" ? { anomalies, open: 2 } : { resolved: 1 };
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }));
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

describe("SelfCheckSection", () => {
  it("lists open anomalies by default, all on request, with kind, severity and announcement state", async () => {
    stubFetch();
    const { container } = render(<I18nProvider><SelfCheckSection /></I18nProvider>);
    await waitFor(() => expect(container.textContent).toMatch(/Cache prompt ditulis ulang/));
    expect(container.textContent).toMatch(/Model menolak autentikasi/);
    expect(container.textContent).not.toMatch(/store\.ts dibaca/);
    expect(container.querySelectorAll("li")).toHaveLength(2);
    fireEvent.click(within(container).getByRole("button", { name: /^(Semua|All) \(3\)$/ }));
    expect(container.textContent).toMatch(/store\.ts dibaca/);
  });

  it("resolves one anomaly or all of them through the API, then reloads", async () => {
    const calls = stubFetch();
    const { container } = render(<I18nProvider><SelfCheckSection /></I18nProvider>);
    await waitFor(() => expect(container.querySelectorAll("li")).toHaveLength(2));
    fireEvent.click(within(container.querySelectorAll("li")[0] as HTMLElement).getByRole("button"));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/api/pro/self-check/a1/resolve"))).toBe(true));
    fireEvent.click(within(container).getByRole("button", { name: /(Tandai semua sudah diaudit|Mark all audited)/ }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/api/pro/self-check/resolve-all"))).toBe(true));
    await waitFor(() => expect(calls.filter((c) => c.method === "GET").length).toBeGreaterThanOrEqual(3));
  });
});

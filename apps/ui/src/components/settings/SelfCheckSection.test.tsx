import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n";
import { SelfCheckSection, auditPrompt } from "./SelfCheckSection";

vi.mock("@/lib/auth/session", () => ({ readBrowserToken: () => "token" }));

const anomalies = [
  { id: "a1", runId: "run-aaaa1111", kind: "token_leak", severity: "warn", summary: "Cache prompt ditulis ulang 119 ribu token", at: "2026-11-30T04:05:00Z", notifiedAt: "2026-11-30T04:08:00Z" },
  { id: "a2", runId: "run-bbbb2222", kind: "model_error", severity: "critical", summary: "Model menolak autentikasi", at: "2026-11-30T03:44:00Z" },
  { id: "a3", runId: "run-cccc3333", kind: "loop", severity: "warn", summary: "store.ts dibaca 6x", at: "2026-11-29T19:00:00Z", resolvedAt: "2026-11-30T01:00:00Z",
    resolvedBy: "viper", audit: { verdict: "expected", finding: "Pengguna sengaja menguji loop.", proposedFix: "Tidak perlu perubahan." } },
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
    fireEvent.click(within(container.querySelectorAll("li")[0] as HTMLElement).getByRole("button", { name: /^(Sudah diaudit|Audited)$/ }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/api/pro/self-check/a1/resolve"))).toBe(true));
    fireEvent.click(within(container).getByRole("button", { name: /(Tandai semua sudah diaudit|Mark all audited)/ }));
    await waitFor(() => expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/api/pro/self-check/resolve-all"))).toBe(true));
    await waitFor(() => expect(calls.filter((c) => c.method === "GET").length).toBeGreaterThanOrEqual(3));
  });

  it("Audit by Viper opens a NEW chat with an audit prompt (not sent), and shows Viper's verdict, finding and fix", async () => {
    stubFetch();
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    localStorage.setItem("viper:last_conversation_id", "conversation-old");
    const { container } = render(<I18nProvider><SelfCheckSection /></I18nProvider>);
    await waitFor(() => expect(container.querySelectorAll("li")).toHaveLength(2));
    fireEvent.click(within(container.querySelectorAll("li")[1] as HTMLElement).getByRole("button", { name: /Audit (oleh|by) Viper/ }));
    expect(localStorage.getItem("viper:last_conversation_id")).toBeNull();
    const url = String(assign.mock.calls[0]![0]);
    expect(url.startsWith("/chat?prompt=")).toBe(true);
    const prompt = decodeURIComponent(url.slice("/chat?prompt=".length));
    expect(prompt).toBe(auditPrompt(anomalies[1] as never));
    expect(prompt).toMatch(/a2[\s\S]*run-bbbb2222[\s\S]*viper_usage[\s\S]*self_check_resolve/);
    expect(prompt).toMatch(/Jangan mengubah kode/);
    fireEvent.click(within(container).getByRole("button", { name: /^(Semua|All) \(3\)$/ }));
    expect(container.textContent).toMatch(/(diaudit oleh Viper|audited by Viper)/);
    expect(container.textContent).toMatch(/Pengguna sengaja menguji loop/);
    expect(container.textContent).toMatch(/Tidak perlu perubahan/);
  });

  it("the Tell Viper switch saves selfCheckNotify through the runtime optimization API", async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body as string | undefined });
      const body = url.endsWith("/runtime/optimization") ? { selfCheckNotify: true } : { anomalies: [], open: 0 };
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }));
    const { container } = render(<I18nProvider><SelfCheckSection /></I18nProvider>);
    const toggle = within(container).getByRole("switch");
    await waitFor(() => expect(toggle.getAttribute("aria-checked")).toBe("true"));
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    await waitFor(() => expect(calls.some((c) => c.method === "PUT" && c.url.endsWith("/api/pro/runtime/optimization")
      && c.body === JSON.stringify({ selfCheckNotify: false }))).toBe(true));
  });
});

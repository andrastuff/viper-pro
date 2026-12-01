import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { resetModelConfigStore } from "@/lib/chat/use-model-config";
import { updatePrefs } from "@/lib/prefs";
import { AntigravityPlugin } from "./AntigravityPlugin";

afterEach(() => { cleanup(); resetModelConfigStore(); vi.unstubAllGlobals(); });

it("connects locally via auth tab, switches to models tab, and refreshes the model picker", async () => {
  updatePrefs({ locale: "id" });
  const fetcher = vi.fn<typeof fetch>(async (url, options) => {
    if (String(url).includes("/api/v1/models")) {
      return Response.json({ current: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" }, providers: [], efforts: [] });
    }
    return Response.json({ credentialSaved: options?.method === "POST" });
  });
  vi.stubGlobal("fetch", fetcher);
  const changed = vi.fn(); window.addEventListener("viper:model-changed", changed);
  try {
    render(<I18nProvider><AntigravityPlugin /></I18nProvider>);
    fireEvent.click(screen.getByRole("button", { name: /^(Kelola|Hubungkan|Manage|Connect) Antigravity · Google AI$/ }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Hubungkan" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Hubungkan" }));
    await screen.findByRole("button", { name: "Putuskan Sambungan" });
    expect(changed).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledWith(expect.stringMatching(/antigravity\/connect-local$/), expect.objectContaining({ method: "POST" }));
  } finally { window.removeEventListener("viper:model-changed", changed); }
});

it("shows local-only failures without marking the account connected", async () => {
  updatePrefs({ locale: "id" });
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (url, options) => {
    if (String(url).includes("/api/v1/models")) {
      return Response.json({ current: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" }, providers: [], efforts: [] });
    }
    return options?.method === "POST"
      ? Response.json({ error: { code: "LOCAL_ONLY", message: "local only" } }, { status: 403 })
      : Response.json({ credentialSaved: false });
  }));
  render(<I18nProvider><AntigravityPlugin /></I18nProvider>);
  fireEvent.click(screen.getByRole("button", { name: /^(Kelola|Hubungkan|Manage|Connect) Antigravity · Google AI$/ }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Hubungkan" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Hubungkan" }));
  expect((await screen.findByRole("alert")).textContent).toContain("mesin server Viper");
  expect(screen.queryByRole("button", { name: "Putuskan Sambungan" })).toBeNull();
});

it("displays connected email on models tab and starts Google OAuth switch on auth tab", async () => {
  updatePrefs({ locale: "id" });
  const popup = { opener: {} as unknown, location: { replace: vi.fn() }, close: vi.fn() };
  vi.stubGlobal("open", vi.fn(() => popup));
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (url, options) => {
    if (String(url).includes("/api/v1/models")) {
      return Response.json({ current: { provider: "antigravity", model: "gemini-4-hydrogen-sonar", effort: "medium" }, providers: [], efforts: [] });
    }
    if (String(url).endsWith("/connect") && options?.method === "POST") {
      return Response.json({ credentialSaved: false, url: "https://accounts.google.com/o/oauth2/v2/auth?client_id=123", attempt: "waiting" });
    }
    return Response.json({ credentialSaved: true, email: "ardiandra45@gmail.com", attempt: "idle" });
  }));
  render(<I18nProvider><AntigravityPlugin /></I18nProvider>);
  fireEvent.click(screen.getByRole("button", { name: /^(Kelola|Hubungkan|Manage|Connect) Antigravity · Google AI$/ }));
  expect(await screen.findByText(/Terhubung sebagai ardiandra45@gmail\.com/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Otorisasi & Akun Baru" }));
  fireEvent.click(await screen.findByRole("button", { name: "Ganti Akun Google (Tab Baru)" }));
  await waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(expect.stringContaining("https://accounts.google.com/o/oauth2/v2/auth")));
});

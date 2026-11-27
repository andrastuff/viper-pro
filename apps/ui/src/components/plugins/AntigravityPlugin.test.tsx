import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { updatePrefs } from "@/lib/prefs";
import { AntigravityPlugin } from "./AntigravityPlugin";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it("connects locally and refreshes the model picker", async () => {
  updatePrefs({ locale: "id" });
  const fetcher = vi.fn<typeof fetch>(async (_url, options) => Response.json({ credentialSaved: options?.method === "POST" }));
  vi.stubGlobal("fetch", fetcher);
  const changed = vi.fn(); window.addEventListener("viper:model-changed", changed);
  try {
    render(<I18nProvider><AntigravityPlugin /></I18nProvider>);
    fireEvent.click(screen.getByRole("button", { name: "Antigravity Google AI Integration" }));
    await waitFor(() => expect((screen.getByRole("button", { name: "Hubungkan" }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole("button", { name: "Hubungkan" }));
    await screen.findByRole("button", { name: "Putuskan" });
    expect(changed).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledWith(expect.stringMatching(/antigravity\/connect-local$/), expect.objectContaining({ method: "POST" }));
  } finally { window.removeEventListener("viper:model-changed", changed); }
});

it("shows local-only failures without marking the account connected", async () => {
  updatePrefs({ locale: "id" });
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (_url, options) => options?.method === "POST"
    ? Response.json({ error: { code: "LOCAL_ONLY", message: "local only" } }, { status: 403 })
    : Response.json({ credentialSaved: false })));
  render(<I18nProvider><AntigravityPlugin /></I18nProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Antigravity Google AI Integration" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Hubungkan" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Hubungkan" }));
  expect((await screen.findByRole("alert")).textContent).toContain("mesin server Viper");
  expect(screen.queryByRole("button", { name: "Putuskan" })).toBeNull();
});

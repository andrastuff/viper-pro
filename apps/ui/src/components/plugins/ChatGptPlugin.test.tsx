import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ChatGptPlugin } from "./ChatGptPlugin";

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("opens the official authorization URL and keeps credentials out of UI responses", async () => {
  const popup = { opener: window, location: { replace: vi.fn() }, close: vi.fn() };
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  const fetcher = vi.fn<typeof fetch>(async (_url, options) => options?.method === "POST"
    ? Response.json({ url: "https://auth.openai.com/api/accounts/authorize?state=example" })
    : Response.json({ connected: false, attempt: "idle" }));
  vi.stubGlobal("fetch", fetcher);
  render(<ChatGptPlugin />);
  fireEvent.click(screen.getByRole("button", { name: /^(Kelola|Hubungkan|Manage|Connect) ChatGPT plan$/ }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Continue with ChatGPT" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Continue with ChatGPT" }));
  await waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(expect.stringContaining("https://auth.openai.com/")));
  expect(popup.opener).toBeNull();
});

it("adds a separately named workspace using a new registration request", async () => {
  const popup = { opener: window, location: { replace: vi.fn() }, close: vi.fn() };
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  const fetcher = vi.fn<typeof fetch>(async (_url, options) => options?.method === "POST"
    ? Response.json({ url: "https://auth.openai.com/api/accounts/authorize?state=example" })
    : Response.json({ connected: true, attempt: "idle", activeConnection: "legacy", connections: [{ id: "legacy", label: "Workspace 1", connected: true }] }));
  vi.stubGlobal("fetch", fetcher);
  render(<ChatGptPlugin />);
  fireEvent.click(screen.getByRole("button", { name: /^(Kelola|Hubungkan|Manage|Connect) ChatGPT plan$/ }));
  fireEvent.change(await screen.findByLabelText("Nama untuk workspace baru (opsional)"), { target: { value: "Business" } });
  fireEvent.click(screen.getByRole("button", { name: "Tambah workspace" }));
  await waitFor(() => expect(popup.location.replace).toHaveBeenCalled());
  const request = fetcher.mock.calls.find(([url]) => String(url).endsWith('/connect'));
  expect(JSON.parse(String(request?.[1]?.body))).toEqual({ add: true, label: "Business" });
});

it("cancels a login still waiting after reload and makes connection buttons available", async () => {
  let waiting = true;
  const fetcher = vi.fn<typeof fetch>(async (url) => {
    if (String(url).endsWith("/cancel")) { waiting = false; return Response.json({ cancelled: true }); }
    return Response.json({ connected: false, attempt: waiting ? "waiting" : "idle", activeConnection: "legacy",
      connections: [{ id: "legacy", label: "Workspace 1", connected: false }] });
  });
  vi.stubGlobal("fetch", fetcher);
  render(<ChatGptPlugin />);
  fireEvent.click(screen.getByRole("button", { name: /^(Kelola|Hubungkan|Manage|Connect) ChatGPT plan$/ }));
  expect((await screen.findByRole("button", { name: "Tambah workspace" }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Batalkan login" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Tambah workspace" }) as HTMLButtonElement).disabled).toBe(false));
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith("/cancel"))).toBe(true);
});

it("refuses an authorization URL on another host", async () => {
  const popup = { opener: window, location: { replace: vi.fn() }, close: vi.fn() };
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (_url, options) => options?.method === "POST"
    ? Response.json({ url: "https://example.org/steal" }) : Response.json({ connected: false, attempt: "idle" })));
  render(<ChatGptPlugin />);
  fireEvent.click(screen.getByRole("button", { name: /^(Kelola|Hubungkan|Manage|Connect) ChatGPT plan$/ }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Continue with ChatGPT" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Continue with ChatGPT" }));
  await screen.findByRole("alert");
  expect(popup.close).toHaveBeenCalledOnce(); expect(popup.location.replace).not.toHaveBeenCalled();
});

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
  fireEvent.click(screen.getByRole("button", { name: "ChatGPT plan integration" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Continue with ChatGPT" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Continue with ChatGPT" }));
  await waitFor(() => expect(popup.location.replace).toHaveBeenCalledWith(expect.stringContaining("https://auth.openai.com/")));
  expect(popup.opener).toBeNull();
});

it("refuses an authorization URL on another host", async () => {
  const popup = { opener: window, location: { replace: vi.fn() }, close: vi.fn() };
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  vi.stubGlobal("fetch", vi.fn<typeof fetch>(async (_url, options) => options?.method === "POST"
    ? Response.json({ url: "https://example.org/steal" }) : Response.json({ connected: false, attempt: "idle" })));
  render(<ChatGptPlugin />);
  fireEvent.click(screen.getByRole("button", { name: "ChatGPT plan integration" }));
  await waitFor(() => expect((screen.getByRole("button", { name: "Continue with ChatGPT" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Continue with ChatGPT" }));
  await screen.findByRole("alert");
  expect(popup.close).toHaveBeenCalledOnce(); expect(popup.location.replace).not.toHaveBeenCalled();
});

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { updatePrefs } from "@/lib/prefs";
import { MemoryPanel } from "./MemoryPanel";
import { MemorySuggestionCard } from "./MemorySuggestionCard";

const note = { schemaVersion: 1, noteId: "n", revision: 1, status: "active", trust: "user_asserted", text: "Laporan singkat", createdAt: 1, updatedAt: 1 };
beforeEach(() => { updatePrefs({ locale: "id" }); document.cookie = "APP_TOKEN=fixture; path=/"; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.cookie = "APP_TOKEN=; max-age=0; path=/"; });

it("a proposal stays unsaved until approval; editable plaintext is safe and retry ID is stable", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ ...note, text: "Rinci" }));
  vi.stubGlobal("fetch", fetch);
  render(<MemorySuggestionCard suggestion={{ id: "result-message", text: "<script>alert(1)</script>", reason: "Review" }} />);
  expect(fetch).not.toHaveBeenCalled();
  expect(document.querySelector("script")).toBeNull();
  fireEvent.change(screen.getByLabelText("Isi memori"), { target: { value: "Rinci" } });
  fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
  await screen.findByText("Memori tersimpan");
  expect(JSON.parse(String(fetch.mock.calls[0]![1]?.body))).toMatchObject({ text: "Rinci" });
  expect(localStorage.getItem("viper:memory")).toBeNull();
});

it("memory settings add, correct under revision guard, and confirm deletion", async () => {
  let current = [note];
  const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
    const url = String(input);
    if (init?.method === "GET") return Response.json({ schemaVersion: 1, items: current, hasMore: false });
    if (url.endsWith("/delete")) { current = []; return Response.json({ ...note, status: "deleted", revision: 3 }); }
    const body = JSON.parse(String(init?.body)); current = [{ ...note, text: body.text, revision: 2 }]; return Response.json(current[0]);
  });
  vi.stubGlobal("fetch", fetch); render(<MemoryPanel />);
  await screen.findByText("Laporan singkat");
  fireEvent.click(screen.getByRole("button", { name: "Ubah" }));
  fireEvent.change(screen.getByLabelText("Isi memori"), { target: { value: "Laporan rinci" } });
  fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
  await waitFor(() => expect(screen.queryByLabelText('Isi memori')).toBeNull());
  await screen.findByText("Laporan rinci");
  const edit = fetch.mock.calls.find(call => String(call[0]).endsWith("/correct"));
  expect(JSON.parse(String(edit?.[1]?.body))).toMatchObject({ expectedRevision: 1, text: "Laporan rinci" });
  fireEvent.click(screen.getByRole("button", { name: "Hapus" }));
  expect(fetch.mock.calls.some(call => String(call[0]).endsWith("/delete"))).toBe(false);
  const buttons = screen.getAllByRole("button", { name: "Hapus" }); fireEvent.click(buttons.at(-1)!);
  await waitFor(() => expect(screen.queryByText("Laporan rinci")).toBeNull());
  await screen.findByText("Belum ada memori yang sesuai.");
  const deletion = fetch.mock.calls.find(call => String(call[0]).endsWith('/delete'));
  expect(JSON.parse(String(deletion?.[1]?.body)).expectedRevision).toBe(2);
});

it("conflicts remain visible for review and retries keep the same request ID", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ error: { code: "REVISION_CONFLICT", message: "conflict" } }, { status: 409 }));
  vi.stubGlobal("fetch", fetch);
  render(<MemorySuggestionCard suggestion={{ id: "stable", text: "Singkat", reason: "Review" }} />);
  fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
  await screen.findByRole("alert");
  fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
  expect(fetch.mock.calls.map(call => JSON.parse(String(call[1]?.body)).requestId)).toEqual(["stable", "stable"]);
});

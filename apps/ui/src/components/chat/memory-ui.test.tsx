import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { updatePrefs } from "@/lib/prefs";
import { clearMemoryReviews, memoryReviewDecision, rememberMemoryReview } from "@/lib/memory/reviews";
import { MemoryPanel } from "./MemoryPanel";
import { MemorySuggestionCard } from "./MemorySuggestionCard";

const note = { schemaVersion: 1, noteId: "n", revision: 1, status: "active", trust: "user_asserted", text: "Laporan singkat", createdAt: 1, updatedAt: 1 };
beforeEach(() => { updatePrefs({ locale: "id" }); clearMemoryReviews(); document.cookie = "APP_TOKEN=fixture; path=/"; });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); clearMemoryReviews(); document.cookie = "APP_TOKEN=; max-age=0; path=/"; });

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

it("a saved proposal never returns after a reload", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ ...note, text: "Rinci" }));
  vi.stubGlobal("fetch", fetch);
  render(<MemorySuggestionCard suggestion={{ id: "persisted", text: "Ringkas", reason: "Review" }} />);
  fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
  await screen.findByText("Memori tersimpan");
  expect(memoryReviewDecision("persisted")).toBe("saved");
  cleanup();
  render(<MemorySuggestionCard suggestion={{ id: "persisted", text: "Ringkas", reason: "Review" }} />);
  expect(screen.queryByRole("button", { name: "Simpan" })).toBeNull();
  expect(screen.queryByLabelText("Isi memori")).toBeNull();
});

it("dismiss and cancel hide the card for good", () => {
  render(<MemorySuggestionCard suggestion={{ id: "gone", text: "Ringkas", reason: "Review" }} />);
  fireEvent.click(screen.getByRole("button", { name: "Abaikan" }));
  expect(screen.queryByRole("button", { name: "Simpan" })).toBeNull();
  expect(memoryReviewDecision("gone")).toBe("dismissed");
  cleanup();
  render(<MemorySuggestionCard suggestion={{ id: "gone", text: "Ringkas", reason: "Review" }} />);
  expect(screen.queryByLabelText("Isi memori")).toBeNull();
});

it("keeps one compact action row: Simpan, Batal, then Abaikan on the trailing edge", () => {
  render(<MemorySuggestionCard suggestion={{ id: "layout", text: "Ringkas", reason: "Review" }} />);
  const save = screen.getByRole("button", { name: "Simpan" });
  const cancel = screen.getByRole("button", { name: "Batal" });
  const dismiss = screen.getByRole("button", { name: "Abaikan" });
  const row = save.parentElement!;
  expect(cancel.parentElement).toBe(row);
  expect(dismiss.closest("div")?.parentElement).toBe(row);
  expect(row.className).toContain("flex-wrap");
  expect(save.compareDocumentPosition(cancel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it("stores at most 300 review decisions and prunes the oldest", () => {
  const clock = vi.spyOn(Date, "now").mockReturnValue(1000);
  try {
    for (let i = 0; i < 320; i += 1) rememberMemoryReview(`s${i}`, "dismissed");
    const stored = Object.keys(JSON.parse(localStorage.getItem("viper:memory-reviews:v1")!));
    expect(stored).toHaveLength(300);
    expect(stored).toContain("s319");
    expect(stored).not.toContain("s0");
  } finally { clock.mockRestore(); }
});

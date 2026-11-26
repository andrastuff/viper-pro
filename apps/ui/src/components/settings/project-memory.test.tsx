import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { updatePrefs } from "@/lib/prefs";
import { ProjectMemoryPanel } from "./ProjectMemoryPanel";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.cookie = "APP_TOKEN=; max-age=0; path=/";
});

it("loads project notes on demand and edits the observed revision", async () => {
  updatePrefs({ locale: "id" });
  document.cookie = "APP_TOKEN=fixture; path=/";
  const note = { id: "note", title: "Aturan laporan", body: "Gunakan data bulan lalu.", revision: 3, expiresAt: null, updatedBy: "actor" };
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, options) => {
    if (options?.method === "PUT") return Response.json({ ...note, revision: 4 });
    if (String(url).endsWith("/note")) return Response.json(note);
    return Response.json({ items: [{ ...note, project: "report", kind: "decision", snippet: note.body }] });
  });
  vi.stubGlobal("fetch", fetch);
  render(<ProjectMemoryPanel />);
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Memori proyek" }));
  fireEvent.click(await screen.findByRole("button", { name: note.title }));
  fireEvent.change(await screen.findByLabelText("Isi catatan"), { target: { value: "Gunakan data bulan ini." } });
  fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
  await waitFor(() => expect(screen.queryByLabelText("Isi catatan")).toBeNull());
  const update = fetch.mock.calls.find(([, options]) => options?.method === "PUT");
  expect(JSON.parse(String(update?.[1]?.body))).toEqual({ revision: 3, body: "Gunakan data bulan ini.", expiresAt: null });
});

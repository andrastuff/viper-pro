import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { updatePrefs } from "@/lib/prefs";
import { PersistentAgents } from "./PersistentAgents";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it.each(["completed", "partial"])("forwards a %s inbox result to the agent selected for the new task", async status => {
  updatePrefs({ locale: "id" });
  const reviewer = { id: "reviewer", name: "Reviewer", instructions: "Periksa laporan.", revision: 1 };
  const writer = { ...reviewer, id: "writer", name: "Writer" };
  const report = { id: "report", status, title: "Periksa laporan", dueAt: "2026-12-01T09:00:00Z" };
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, options) => {
    if (options?.method === "POST") return Response.json(report);
    if (String(url).endsWith("/reviewer/tasks")) return Response.json({ tasks: [report] });
    if (String(url).endsWith("/writer/tasks")) return Response.json({ tasks: [] });
    return Response.json({ agents: [reviewer, writer] });
  });
  vi.stubGlobal("fetch", fetch);

  render(<I18nProvider><PersistentAgents /></I18nProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Teruskan hasil" }));
  fireEvent.change(screen.getByLabelText("Pilih agen"), { target: { value: writer.id } });
  fireEvent.change(screen.getByLabelText("Tugas"), { target: { value: "Ringkas temuan." } });
  fireEvent.click(screen.getByRole("button", { name: "Kirim tugas" }));

  await waitFor(() => expect(fetch).toHaveBeenCalledWith(expect.stringMatching(/\/writer\/tasks$/),
    expect.objectContaining({ method: "POST" })));
  const post = fetch.mock.calls.find(([, options]) => options?.method === "POST");
  expect(JSON.parse(String(post?.[1]?.body))).toEqual({
    prompt: "Ringkas temuan.", sourceId: report.id,
    requestId: expect.stringMatching(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/),
  });
});

it("shows why an inbox task is partial, and still reads an older core", async () => {
  updatePrefs({ locale: "id" });
  const agent = { id: "reviewer", name: "Reviewer", instructions: "Periksa.", revision: 1 };
  const task = (id: string, extra: object) => ({ id, status: "partial", title: id, dueAt: "2026-12-01T09:00:00Z", ...extra });
  vi.stubGlobal("fetch", vi.fn<typeof globalThis.fetch>(async url => String(url).endsWith("/tasks")
    ? Response.json({ tasks: [task("a", { partialKind: "answered" }), task("b", { partialKind: "unconfirmed" }), task("c", {})] })
    : Response.json({ agents: [agent] })));
  render(<I18nProvider><PersistentAgents /></I18nProvider>);
  expect((await screen.findByText(/Dijawab · ada langkah gagal/)).textContent).toMatch(/^a/);
  expect(screen.getByText(/Hasil belum pasti/).textContent).toMatch(/^b/);
  expect(screen.getByText(/Sebagian/).textContent).toMatch(/^c/);
});

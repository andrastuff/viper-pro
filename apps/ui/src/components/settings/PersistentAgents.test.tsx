import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { updatePrefs } from "@/lib/prefs";
import { PersistentAgents } from "./PersistentAgents";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("forwards an inbox result to the agent selected for the new task", async () => {
  updatePrefs({ locale: "id" });
  const reviewer = { id: "reviewer", name: "Reviewer", instructions: "Periksa laporan.", revision: 1 };
  const writer = { ...reviewer, id: "writer", name: "Writer" };
  const report = { id: "report", status: "completed", title: "Periksa laporan", dueAt: "2026-12-01T09:00:00Z" };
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

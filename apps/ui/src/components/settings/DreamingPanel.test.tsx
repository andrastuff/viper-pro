import * as React from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DreamingPanel } from "./DreamingPanel";

const api = vi.hoisted(() => ({ workspace: vi.fn(), settings: vi.fn(), save: vi.fn(), sources: vi.fn(),
  grant: vi.fn(), runs: vi.fn(), proposals: vi.fn(), review: vi.fn(), evidence: vi.fn() }));
const auditApi = vi.hoisted(() => ({ settings: vi.fn(), report: vi.fn(), candidates: vi.fn(), runs: vi.fn(), save: vi.fn(), run: vi.fn() }));
vi.mock("@/lib/memory/dreaming", () => ({ dreaming: api, dreamingAudit: auditApi }));
vi.mock("@/lib/i18n", () => ({ useI18n: () => ({ locale: "id" }) }));
vi.mock("@/lib/chat/use-chat", () => ({ useChat: () => ({ driver: {}, state: { conversationId: "c1", status: "idle" } }) }));
vi.mock("@/components/chat/use-conversations", () => ({ useConversations: () => [{ id: "c1", title: "Percakapan pertama" }] }));

const initial = { contractVersion: 1, revision: 0, mode: "personal", enabled: false, model: null, maxTokensPerRun: 8000,
  schedule: { timezone: "UTC", startTime: "02:00", endTime: "05:00", daysOfWeek: [0, 1, 2, 3, 4, 5, 6], minIdleMinutes: 15 } };
const proposal = { candidate: { id: "p1", runId: "r1", kind: "preference", action: "propose", summary: "Gunakan bahasa Indonesia.",
  revision: 0, state: "pending", evidence: [{ id: "m1", kind: "message", observedAt: "2026-11-28T00:00:00.000Z" }] }, rationale: "Dua percakapan" };

beforeEach(() => {
  api.workspace.mockResolvedValue({ workspaceId: "w1" });
  api.settings.mockResolvedValue({ settings: initial, available: true });
  api.sources.mockResolvedValue({ items: [], next: null });
  api.grant.mockResolvedValue(undefined);
  api.runs.mockResolvedValue({ items: [{ id: "r1" }], next: null });
  api.proposals.mockResolvedValue({ items: [proposal] });
  api.evidence.mockResolvedValue({ items: [{ id: "m1", conversationId: "c1", text: "Gunakan bahasa Indonesia.", observedAt: "2026-11-28T00:00:00.000Z" }] });
  api.save.mockImplementation(async (_workspace, value) => ({ settings: { ...value, revision: 1 } }));
  api.review.mockResolvedValue({ proposal: { ...proposal, candidate: { ...proposal.candidate, state: "accepted", revision: 1 } } });
  auditApi.settings.mockRejectedValue(new Error("HTTP_403"));
  auditApi.report.mockResolvedValue({});
  auditApi.candidates.mockResolvedValue({ candidates: [] });
  auditApi.runs.mockResolvedValue({ items: [] });
});
afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("saves explicit provider consent, selected sources and reviewed preferences", async () => {
  render(<DreamingPanel />);
  expect(await screen.findByText(/dikirim ke provider model/)).toBeTruthy();
  const conversation = await screen.findByRole("checkbox", { name: "Percakapan pertama" });
  expect((conversation as HTMLInputElement).checked).toBe(false);
  fireEvent.click(conversation);
  await waitFor(() => expect(api.grant).toHaveBeenCalledWith("w1", "c1", true));
  fireEvent.change(screen.getByLabelText("Model ID"), { target: { value: "gemini-fixture" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Aktifkan Dreaming untuk workspace pribadi" }));
  expect(api.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
  await waitFor(() => expect(api.save).toHaveBeenCalledWith("w1", expect.objectContaining({
    enabled: true, model: { provider: "antigravity", model: "gemini-fixture" },
  })));
  fireEvent.click(await screen.findByRole("button", { name: "Lihat bukti" }));
  expect(await screen.findByRole("link", { name: "Buka percakapan" })).toHaveProperty("href", "http://localhost:3000/chat/c1");
  fireEvent.click(await screen.findByRole("button", { name: "Terima" }));
  await waitFor(() => expect(api.review).toHaveBeenCalledWith("w1", proposal, "accept", {}));
  expect(await screen.findByText("accepted")).toBeTruthy();
});

it("shows an unavailable state when the server cannot load Dreaming", async () => {
  api.workspace.mockRejectedValueOnce(new Error("HTTP_404"));
  render(<DreamingPanel />);
  expect((await screen.findByRole("alert")).textContent).toContain("Dreaming belum tersedia");
  expect(api.save).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Coba lagi" }));
  expect(await screen.findByLabelText("Model ID")).toBeTruthy();
  expect(screen.queryByRole("alert")).toBeNull();
});

it("reloads saved settings and never enables an unavailable provider", async () => {
  api.settings.mockResolvedValue({ settings: { ...initial, enabled: true, revision: 2,
    model: { provider: "antigravity", model: "gemini-saved" } }, available: false });
  const view = render(<DreamingPanel />);
  expect(await screen.findByDisplayValue("gemini-saved")).toBeTruthy();
  expect((screen.getByRole("checkbox", { name: "Aktifkan Dreaming untuk workspace pribadi" }) as HTMLInputElement).checked).toBe(true);
  view.unmount();
  api.settings.mockResolvedValue({ settings: initial, available: false });
  render(<DreamingPanel />);
  const enabled = await screen.findByRole("checkbox", { name: "Aktifkan Dreaming untuk workspace pribadi" });
  expect((enabled as HTMLInputElement).disabled).toBe(true);
  expect(api.save).not.toHaveBeenCalled();
});

it("shows and saves the separate audit schedule for an authorized operator", async () => {
  const auditSettings = { ...initial, mode: "installation_audit", model: undefined, enabled: true };
  auditApi.settings.mockResolvedValue({ settings: auditSettings, available: true });
  auditApi.report.mockResolvedValue({ from: "2026-11-20T00:00:00.000Z", to: "2026-11-27T00:00:00.000Z",
    version: "test", truncated: false, findings: [{ fingerprint: "f", kind: "model", count: 1,
      total: 2, sufficientSample: false, evidence: ["event-1"], recommendation: "Review failures" }] });
  auditApi.save.mockImplementation(async value => ({ settings: { ...value, revision: 1 } }));
  render(<DreamingPanel />);
  expect(await screen.findByText("Audit instalasi · Operator")).toBeTruthy();
  expect(screen.getByText(/sampel kecil/)).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox", { name: "Jadwalkan audit" }));
  fireEvent.click(screen.getByRole("button", { name: "Simpan audit" }));
  await waitFor(() => expect(auditApi.save).toHaveBeenCalledWith(expect.objectContaining({ enabled: false, mode: "installation_audit" })));
});

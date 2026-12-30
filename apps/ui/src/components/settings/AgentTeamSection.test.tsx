import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, waitFor, within } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n";
import { AgentTeamSection } from "./AgentTeamSection";

const view = { enabled: false, tools: ["os_file_read", "os_grep"], custom: [],
  skills: [{ name: "invoice-reader", skill: "invoices", description: "reads invoices", instructions: "x", tier: "fast" as const, tools: ["os_file_read"] }],
  builtin: [{ name: "explorer", description: "reads code", instructions: "x", tier: "fast" as const, tools: ["os_file_read"] }] };

function api(save = vi.fn(async (profiles: unknown[]) => ({ ok: true as const, data: { custom: profiles as never } }))) {
  return { save, api: ({
    profiles: async () => ({ ok: true as const, data: view }),
    metrics: async () => ({ ok: true as const, data: { profiles: [{ profile: "explorer", runs: 4, completed: 3, unsuccessful: 1, successRate: 0.75, avgTokens: 41601 }] } }),
    saveCustom: save,
  }) as never };
}

describe("AgentTeamSection", () => {
  it("shows built-in profiles with their usage and that sub-agents are off", async () => {
    const { container } = render(<I18nProvider><AgentTeamSection api={api().api} /></I18nProvider>);
    await waitFor(() => expect(container.textContent).toMatch(/explorer/));
    expect(container.textContent).toMatch(/75%/);
    expect(container.textContent).toMatch(/tidak tersedia/);
    expect(container.textContent).toMatch(/invoice-reader/);
    expect(container.textContent).toMatch(/skill invoices/);
  });

  it("shows why runs of a profile were partial next to the strict share of completed runs", async () => {
    const metric = { profile: "explorer", runs: 34, completed: 26, unsuccessful: 8, successRate: 26 / 34, avgTokens: null };
    const show = async (extra: object) => {
      const client = { ...(api().api as object), metrics: async () => ({ ok: true as const, data: { profiles: [{ ...metric, ...extra }] } }) } as never;
      const { container, unmount } = render(<I18nProvider><AgentTeamSection api={client} /></I18nProvider>);
      await waitFor(() => expect(container.textContent).toMatch(/34 run/));
      const text = container.textContent ?? "";
      unmount();
      return text;
    };
    expect(await show({ partial: { answered: 2, unconfirmed: 0, limit: 3 } }))
      .toContain("34 run · 76% selesai · 2 dijawab dengan langkah gagal · 3 terhenti di batas");
    expect(await show({ partial: { answered: 0, unconfirmed: 1, limit: 0 } })).toContain("76% selesai · 1 belum pasti");
    expect(await show({})).toMatch(/76% selesai(?! ·)/); // older core
  });

  it("adds a custom profile through the API and shows core's refusal", async () => {
    const { save, api: client } = api();
    const { container } = render(<I18nProvider><AgentTeamSection api={client} /></I18nProvider>);
    const scope = within(container);
    await waitFor(() => expect(scope.getAllByTestId("agent-profile-form")).toHaveLength(1));
    const fields = container.querySelectorAll("input, textarea");
    fireEvent.change(fields[0]!, { target: { value: "translator" } });
    fireEvent.change(fields[1]!, { target: { value: "translates documents" } });
    fireEvent.change(fields[2]!, { target: { value: "Translate faithfully." } });
    fireEvent.click(scope.getByLabelText("os_grep"));
    fireEvent.submit(scope.getByTestId("agent-profile-form"));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]![0]).toEqual([expect.objectContaining({ name: "translator", tools: ["os_grep"], tier: "fast" })]);
    await waitFor(() => expect(container.textContent).toMatch(/translator/));

    save.mockResolvedValueOnce({ ok: false, message: "x: tool tidak dikenal" } as never);
    fireEvent.submit(scope.getByTestId("agent-profile-form"));
    await waitFor(() => expect(container.textContent).toMatch(/tidak dikenal/));
  });
});

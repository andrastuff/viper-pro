import { describe, expect, it, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, within } from "@testing-library/react";
import * as React from "react";
import { PlanChecklist } from "./PlanChecklist";
import { I18nProvider } from "@/lib/i18n";
import type { ChatMessage, ToolActivity } from "@/lib/chat/types";

afterEach(() => {
  cleanup();
});

function renderWithI18n(ui: React.ReactNode) {
  return render(<I18nProvider>{ui}</I18nProvider>);
}

describe("PlanChecklist component", () => {
  it("renders nothing when message has no progress tools", () => {
    const message: ChatMessage = {
      id: "m1",
      role: "assistant",
      text: "hello",
      createdAt: 1000,
      streaming: false,
      tools: [],
    };
    const { container } = renderWithI18n(<PlanChecklist message={message} />);
    expect(container.firstChild).toBeNull();
  });

  it("renders goal, status, completed items, next items, and blockers", () => {
    const tools: ToolActivity[] = [
      {
        id: "t1",
        name: "progress_update",
        title: "Update Plan",
        status: "succeeded",
        arguments: {
          goal: "Selesaikan Migrasi Database",
          status: "working",
          completed: ["Skema dibuat", "Seed data disiapkan"],
          next: ["Jalankan migrasi", "Verifikasi integritas data"],
          blockers: ["Menunggu persetujuan admin"],
        },
      },
    ];

    const message: ChatMessage = {
      id: "m2",
      role: "assistant",
      text: "Plan updated",
      createdAt: 1000,
      streaming: true,
      tools,
    };

    const { rerender } = renderWithI18n(<PlanChecklist message={message} />);
    expect(screen.getByText("Selesaikan Migrasi Database")).toBeDefined();
    expect(screen.getByText("Sedang berjalan")).toBeDefined();
    expect(screen.getByText("Skema dibuat")).toBeDefined();
    expect(screen.getByText("Seed data disiapkan")).toBeDefined();
    expect(screen.getByText("Jalankan migrasi").closest("li")?.getAttribute("aria-current")).toBe("step");
    expect(screen.getByText("Verifikasi integritas data")).toBeDefined();
    expect(screen.getByText("Hambatan")).toBeDefined();
    expect(screen.getByText("Menunggu persetujuan admin")).toBeDefined();
    rerender(<I18nProvider><PlanChecklist message={{ ...message, streaming: false }} /></I18nProvider>);
    expect(screen.getByText("Belum selesai")).toBeDefined();
    expect(screen.queryByText("Sedang berjalan")).toBeNull();
    expect(screen.getByText("Jalankan migrasi").closest("li")?.hasAttribute("aria-current")).toBe(false);
    expect(screen.getByText("Verifikasi integritas data")).toBeDefined();
  });

  it("renders latest call when consecutive updates exist", () => {
    const tools: ToolActivity[] = [
      {
        id: "t1",
        name: "progress_update",
        title: "Plan 1",
        status: "succeeded",
        arguments: {
          goal: "Step A",
          status: "working",
          completed: [],
          next: ["Task 1"],
        },
      },
      {
        id: "t2",
        name: "progress_update",
        title: "Plan 2",
        status: "succeeded",
        arguments: {
          goal: "Step B final",
          status: "done",
          completed: ["Task 1"],
          next: [],
        },
      },
    ];

    const message: ChatMessage = {
      id: "m3",
      role: "assistant",
      text: "All done",
      createdAt: 1000,
      streaming: false,
      tools,
    };

    renderWithI18n(<PlanChecklist message={message} />);
    const toggle = screen.getByRole("button", { name: /Step B final .* Selesai/ });
    const completed = screen.getByRole("listitem");
    expect(within(completed).getByText("Selesai")).toBeDefined();
    expect(within(completed).getByText("Task 1")).toBeDefined();
    expect(screen.queryByText("Step A")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("Task 1")).toBeNull();
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText("Task 1")).toBeDefined();
  });
});

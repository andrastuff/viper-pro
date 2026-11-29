import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ModelPicker } from "./ModelPicker";
import type { ModelCatalogResponse } from "@/lib/viper/types";

let mockCatalog: ModelCatalogResponse = {
  current: { provider: "gemini", model: "gemini-4-hydrogen", effort: "medium" },
  providers: [{ id: "gemini", name: "Google Gemini", enabled: true,
    models: [{ id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", description: "" }] }],
  efforts: [],
};

const mockSelectModel = vi.fn(async () => ({ ok: true }));

vi.mock("@/lib/chat/use-model-config", () => ({
  useModelConfig: () => ({ catalog: mockCatalog, selectModel: mockSelectModel, error: null }),
}));

afterEach(() => {
  cleanup();
  mockCatalog = {
    current: { provider: "gemini", model: "gemini-4-hydrogen", effort: "medium" },
    providers: [{ id: "gemini", name: "Google Gemini", enabled: true,
      models: [{ id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", description: "" }] }],
    efforts: [],
  };
});

it("keeps the selected model label compact and offers provider details on hover", () => {
  render(<ModelPicker />);
  expect(screen.getByRole("button").textContent).toBe("Gemini 4 Hydrogen");
  expect(screen.getByTitle("Google Gemini · Gemini 4 Hydrogen")).toBeTruthy();
});

it("displays quota reset badges on limited providers and models when dropdown is opened", () => {
  const futureReset = Date.now() + 90 * 60_000;
  mockCatalog = {
    current: { provider: "antigravity", model: "gemini-3.8-flash-tiered", effort: "medium" },
    providers: [{
      id: "antigravity",
      name: "Antigravity · Google AI Pro",
      enabled: true,
      rateLimit: { limited: true, resetAt: futureReset, exactReset: true, reason: "Kuota akun tercapai (HTTP 429)" },
      models: [{
        id: "gemini-3.8-flash-tiered",
        name: "Gemini 3.8 Flash",
        description: "Model cepat Antigravity",
        rateLimit: { limited: true, resetAt: futureReset, exactReset: true, reason: "Kuota akun tercapai (HTTP 429)" },
      }],
    }],
    efforts: [],
  };

  render(<ModelPicker />);
  fireEvent.click(screen.getByRole("button", { expanded: false }));
  expect(screen.getAllByText(/Reset 1j 30m|Reset 1j 29m/).length).toBeGreaterThanOrEqual(2);
});

it("displays healthy quota percentage and reset window when provider quota is available", () => {
  const futureReset = Date.now() + 45 * 60_000;
  mockCatalog = {
    current: { provider: "antigravity", model: "gemini-4-hydrogen-sonar", effort: "medium" },
    providers: [{
      id: "antigravity",
      name: "Antigravity · Google AI Pro",
      enabled: true,
      quota: { remainingPercent: 80, resetAt: futureReset },
      models: [{
        id: "gemini-4-hydrogen-sonar",
        name: "Gemini 4 Hydrogen",
        description: "Flagship",
        quota: { remainingPercent: 80, resetAt: futureReset },
      }],
    }],
    efforts: [],
  };

  render(<ModelPicker />);
  fireEvent.click(screen.getByRole("button", { expanded: false }));
  expect(screen.getAllByText(/Kuota 80%/).length).toBeGreaterThanOrEqual(2);
});

it("formats fallback model id cleanly when catalog providers are still empty", () => {
  mockCatalog = {
    current: { provider: "anthropic", model: "claude-opus-5-5", effort: "medium" },
    providers: [],
    efforts: [],
  };

  render(<ModelPicker />);
  expect(screen.getByRole("button").textContent).toBe("Claude Opus 5.5");
});

it("formats multi-day reset durations clearly with hr and hides provider badge when other models are available", () => {
  const fiveDaysFiveHours = Date.now() + (5 * 86_400 + 5 * 3600 + 30) * 1000;
  const fortyTwoSec = Date.now() + 42_000;
  mockCatalog = {
    current: { provider: "anthropic", model: "claude-opus-5-5", effort: "medium" },
    providers: [
      {
        id: "anthropic",
        name: "Anthropic Claude",
        enabled: true,
        rateLimit: { limited: true, resetAt: fortyTwoSec, exactReset: false },
        models: [
          { id: "claude-opus-5-5", name: "Claude Opus 5.5", description: "" },
          { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", description: "", rateLimit: { limited: true, resetAt: fortyTwoSec, exactReset: false } },
        ],
      },
      {
        id: "antigravity",
        name: "Antigravity · Google AI Pro",
        enabled: true,
        rateLimit: { limited: true, resetAt: fiveDaysFiveHours, exactReset: true },
        models: [
          { id: "gemini-4-hydrogen-sonar", name: "Gemini 4 Hydrogen", description: "", rateLimit: { limited: true, resetAt: fiveDaysFiveHours, exactReset: true } },
        ],
      },
    ],
    efforts: [],
  };

  render(<ModelPicker />);
  fireEvent.click(screen.getByRole("button", { expanded: false }));
  expect(screen.getAllByText(/Limit · ~42dtk|Limit · ~41dtk/).length).toBe(1);
  expect(screen.getAllByText("Reset 5hr 5j").length).toBe(2);
});

it("renders Thinking Effort selector inside Model & Provider dropdown and updates effort", () => {
  mockSelectModel.mockClear();
  render(<ModelPicker />);
  fireEvent.click(screen.getByRole("button", { expanded: false }));
  expect(screen.getByText("Thinking Effort")).toBeTruthy();
  const highBtn = screen.getByRole("button", { name: "High" });
  fireEvent.click(highBtn);
  expect(mockSelectModel).toHaveBeenCalledWith({ effort: "high" });
});

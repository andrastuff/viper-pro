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

vi.mock("@/lib/chat/use-model-config", () => ({
  useModelConfig: () => ({ catalog: mockCatalog, selectModel: vi.fn(), error: null }),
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

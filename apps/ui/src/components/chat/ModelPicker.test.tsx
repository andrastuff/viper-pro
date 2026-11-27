import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ModelPicker } from "./ModelPicker";

vi.mock("@/lib/chat/use-model-config", () => ({ useModelConfig: () => ({
  catalog: { current: { provider: "gemini", model: "gemini-4-hydrogen", effort: "medium" },
    providers: [{ id: "gemini", name: "Google Gemini", enabled: true,
      models: [{ id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", description: "" }] }], efforts: [] },
  selectModel: vi.fn(), error: null,
}) }));

afterEach(cleanup);

it("keeps the selected model label compact and offers provider details on hover", () => {
  render(<ModelPicker />);
  expect(screen.getByRole("button").textContent).toBe("Gemini 4 Hydrogen");
  expect(screen.getByTitle("Google Gemini · Gemini 4 Hydrogen")).toBeTruthy();
});

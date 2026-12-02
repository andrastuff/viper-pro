import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { LimitDiagnosticsPanel } from "./LimitDiagnosticsPanel";
import { updatePrefs } from "@/lib/prefs";

afterEach(cleanup);

it("loads pause details on demand and shows budget separately from measured provider usage", async () => {
  updatePrefs({ locale: "id" });
  const load = vi.fn(async () => ({ cause: "token_preflight", usedTokens: 17505, maxTokens: 19000, contextWindow: 3000,
    inputTokens: 17500, outputTokens: 5, cachedInputTokens: null, measuredCalls: 1 }));
  render(<LimitDiagnosticsPanel messageId="persisted-note" load={load} />);
  expect(load).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Rincian jeda" }));
  expect(await screen.findByText(/Sisa anggaran run tidak cukup/)).toBeTruthy();
  expect(load).toHaveBeenCalledWith("persisted-note");
  expect(screen.getByText("17.505 / 19.000")).toBeTruthy();
  expect(screen.getByText("17.500")).toBeTruthy();
  expect(screen.queryByText("Input dari cache")).toBeNull();
});

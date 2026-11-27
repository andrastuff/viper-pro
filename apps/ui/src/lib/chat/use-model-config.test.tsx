import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetModelConfigStore, useModelConfig } from "./use-model-config";
import { resolveModelWindow } from "./context-handoff";

function Probe({ label }: { readonly label: string }) {
  const { catalog, loading } = useModelConfig();
  return <div data-testid={label}>{loading ? "loading" : `${catalog.current.model}:${resolveModelWindow(catalog.current.provider, catalog.current.model, catalog)}`}</div>;
}

describe("useModelConfig shared store", () => {
  beforeEach(() => {
    resetModelConfigStore();
  });

  afterEach(() => {
    cleanup();
    resetModelConfigStore();
    vi.restoreAllMocks();
  });

  it("deduplicates initial /api/v1/models fetch across multiple mounted components and propagates backend contextWindow", async () => {
    const fetchMock = vi.fn<typeof fetch>(async () => Response.json({
      current: { provider: "antigravity", model: "gemini-4-hydrogen-sonar", effort: "high", contextWindow: 1_000_000, targetWindow: 65_536 },
      providers: [{ id: "antigravity", name: "Antigravity", enabled: true, models: [{ id: "gemini-4-hydrogen-sonar", name: "Gemini 4 Hydrogen", description: "", contextWindow: 1_000_000 }] }],
      efforts: [],
    }));
    vi.stubGlobal("fetch", fetchMock);

    render(
      <>
        <Probe label="p1" />
        <Probe label="p2" />
        <Probe label="p3" />
        <Probe label="p4" />
      </>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("p1").textContent).toBe("gemini-4-hydrogen-sonar:1000000");
      expect(screen.getByTestId("p4").textContent).toBe("gemini-4-hydrogen-sonar:1000000");
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

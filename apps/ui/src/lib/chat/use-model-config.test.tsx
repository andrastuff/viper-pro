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

  it("keeps the default catalog and reports an error when the server answers without current or providers", async () => {
    localStorage.clear();
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(async () => Response.json({ schemaVersion: 1, items: [], hasMore: false })));
    function ErrorProbe() {
      const { catalog, error } = useModelConfig();
      return <div data-testid="bad">{`${catalog.providers.length}:${error ?? ""}`}</div>;
    }
    render(<ErrorProbe />);
    await waitFor(() => expect(screen.getByTestId("bad").textContent).toBe("0:Katalog model dari server tidak lengkap"));
  });

  it("hydrates the last selected model immediately from localStorage on reload before fetch completes", async () => {
    localStorage.clear();
    const fetchFirst = vi.fn<typeof fetch>(async () => Response.json({
      current: { provider: "antigravity", model: "gemini-4-hydrogen-sonar", effort: "high", contextWindow: 1_000_000 },
      providers: [{ id: "antigravity", name: "Antigravity", enabled: true, models: [{ id: "gemini-4-hydrogen-sonar", name: "Gemini 4 Hydrogen", description: "", contextWindow: 1_000_000 }] }],
      efforts: [],
    }));
    vi.stubGlobal("fetch", fetchFirst);
    const { unmount } = render(<Probe label="first" />);
    await waitFor(() => expect(screen.getByTestId("first").textContent).toBe("gemini-4-hydrogen-sonar:1000000"));
    expect(localStorage.getItem("viper:last_model_selection_v1")).toContain("gemini-4-hydrogen-sonar");
    unmount();

    resetModelConfigStore();
    let resolveReload!: (value: Response) => void;
    const pendingReload = new Promise<Response>((resolve) => { resolveReload = resolve; });
    vi.stubGlobal("fetch", vi.fn<typeof fetch>(() => pendingReload));

    function HintProbe() {
      const { catalog, loading } = useModelConfig();
      return <div data-testid="hint">{`${loading ? "loading" : "ready"}:${catalog.current.model}`}</div>;
    }
    render(<HintProbe />);
    await waitFor(() => expect(screen.getByTestId("hint").textContent).toBe("loading:gemini-4-hydrogen-sonar"));

    resolveReload(Response.json({
      current: { provider: "anthropic", model: "claude-sonnet-5-5", effort: "medium" },
      providers: [],
      efforts: [],
    }));
    await waitFor(() => expect(screen.getByTestId("hint").textContent).toBe("ready:claude-sonnet-5-5"));
  });
});

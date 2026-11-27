import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import * as React from "react";
import { I18nProvider } from "@/lib/i18n";
import { ChatProvider } from "@/lib/chat/use-chat";
import type { ChatDriver } from "@/lib/chat/types";
import { ArtifactPanel } from "./ArtifactPanel";

const fetchGraphMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/viper/code-graph", () => ({ fetchCodeGraph: fetchGraphMock }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const SAMPLE_GRAPH = {
  projectRoot: "d:/dev/app",
  projectName: "core",
  generatedAt: 1000,
  totalFiles: 2,
  focusFile: "src/math.ts",
  nodes: [
    { id: "src/consumer.ts", label: "consumer.ts", path: "src/consumer.ts", group: "src", rank: 0.4, exports: ["total"], status: "error", diagnosticCount: 1, inDegree: 0, outDegree: 1 },
    { id: "src/math.ts", label: "math.ts", path: "src/math.ts", group: "src", rank: 0.6, exports: ["add"], status: "dirty", diagnosticCount: 0, inDegree: 1, outDegree: 0 },
  ],
  edges: [{ from: "src/consumer.ts", to: "src/math.ts" }],
};

function renderPanel(withCodeTool = false) {
  const state = {
    conversationId: "c1",
    status: "idle" as const,
    messages: withCodeTool
      ? [{ id: "m1", role: "assistant" as const, text: "", streaming: false, createdAt: 1, tools: [{ id: "t1", name: "os_file_edit", title: "Edit", status: "succeeded" as const }] }]
      : [],
    pendingApproval: null,
    error: null,
  };
  const driver = {
    getState: () => state,
    subscribe: () => () => undefined,
  } as unknown as ChatDriver;
  return render(
    <I18nProvider>
      <ChatProvider driver={driver}>
        <ArtifactPanel open={true} onClose={() => undefined} />
      </ChatProvider>
    </I18nProvider>,
  );
}

describe("ArtifactPanel Graph tab", () => {
  it("switches to Graph tab, renders interconnected SVG nodes/edges, and opens zoom modal", async () => {
    fetchGraphMock.mockResolvedValue({ graph: SAMPLE_GRAPH, touchedFiles: ["src/math.ts"] });
    renderPanel();

    fireEvent.click(screen.getByRole("button", { name: "Graph" }));
    const svg = await screen.findByRole("img", { name: "Dependency graph core" });
    expect(svg.querySelectorAll("path").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("src/math.ts").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("add")).toBeDefined();

    fireEvent.click(screen.getByTitle("Perbesar graph"));
    expect(await screen.findByRole("dialog", { name: "Code Graph core" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Tutup graph" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Code Graph core" })).toBeNull());

    // Clicking a caller chip changes focus node, and refresh keeps that node selected
    fireEvent.click(screen.getByRole("button", { name: "consumer.ts" }));
    expect(screen.getAllByText("src/consumer.ts").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("total")).toBeDefined();
    fireEvent.click(screen.getByTitle("Refresh graph"));
    await waitFor(() => expect(fetchGraphMock).toHaveBeenCalledTimes(2));
    expect(screen.getByText("total")).toBeDefined();

    // Clicking "Sisipkan ke chat" dispatches composer draft event with node path
    const draftSpy = vi.fn();
    window.addEventListener("viper:composer-draft", draftSpy);
    fireEvent.click(screen.getByRole("button", { name: "Sisipkan ke chat" }));
    expect(draftSpy).toHaveBeenCalledTimes(1);
    window.removeEventListener("viper:composer-draft", draftSpy);
  });

  it("defaults to Graph tab when no artifacts exist but conversation has code tool activity", async () => {
    fetchGraphMock.mockResolvedValue({ graph: SAMPLE_GRAPH, touchedFiles: ["src/math.ts"] });
    renderPanel(true);
    expect(await screen.findByRole("img", { name: "Dependency graph core" })).toBeDefined();
  });
});

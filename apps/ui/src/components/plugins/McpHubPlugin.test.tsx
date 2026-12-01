import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mcpApi, type ExternalMcpServerItem, type McpHubStatus } from "@/lib/plugins/mcp-api";
import { ConnectorPlugins } from "./ConnectorPlugins";
import { McpHubPlugin } from "./McpHubPlugin";

function makeStatus(servers: ExternalMcpServerItem[]): { ok: true; data: McpHubStatus } {
  return { ok: true, data: { configPath: ".viper/mcp.json", servers } };
}

function makeServer(id: string, url: string, allowCount: number, enabled = true): ExternalMcpServerItem {
  return {
    id,
    url,
    enabled,
    roles: ["owner"],
    allowCount,
    denyCount: 0,
    readOnlyCount: allowCount,
    authKind: "none",
    authServices: [],
    authorizationReady: true,
  };
}

describe("McpHubPlugin & McpAddDialog", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("adds, toggles, and removes an external MCP server through the friendly modal", async () => {
    const initial = makeServer("docs", "https://docs.example.com/mcp", 1, true);
    const added = makeServer("catatan", "http://127.0.0.1:7001/mcp", 2, true);

    const statusSpy = vi.spyOn(mcpApi, "status").mockResolvedValue(makeStatus([initial]));
    const saveSpy = vi.spyOn(mcpApi, "save").mockResolvedValue(makeStatus([initial, added]));
    const toggleSpy = vi.spyOn(mcpApi, "toggle").mockResolvedValue(makeStatus([{ ...initial, enabled: false }, added]));
    const removeSpy = vi.spyOn(mcpApi, "remove").mockResolvedValue(makeStatus([added]));

    render(<McpHubPlugin />);
    await waitFor(() => expect(statusSpy).toHaveBeenCalledTimes(1));
    expect(screen.getByText("docs")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Tambah Server MCP/i }));
    fireEvent.click(screen.getByRole("button", { name: "Catatan Lokal" }));
    fireEvent.click(screen.getByRole("button", { name: /Simpan Layanan/i }));

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith({
        id: "catatan",
        url: "http://127.0.0.1:7001/mcp",
        allow: ["note_list", "note_read"],
        readOnly: ["note_list", "note_read"],
        roles: ["owner"],
        authKind: "none",
      });
    });
    expect(await screen.findByText("catatan")).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "Matikan" })[0]!);
    await waitFor(() => expect(toggleSpy).toHaveBeenCalledWith("docs", false));

    fireEvent.click(screen.getByRole("button", { name: "Hapus layanan docs" }));
    await waitFor(() => expect(removeSpy).toHaveBeenCalledWith("docs"));
  });

  it("blocks non-HTTPS remote URLs inside the add dialog before calling backend", async () => {
    vi.spyOn(mcpApi, "status").mockResolvedValue(makeStatus([]));
    const saveSpy = vi.spyOn(mcpApi, "save");

    render(<McpHubPlugin />);
    fireEvent.click(screen.getByRole("button", { name: /Tambah Server MCP/i }));

    fireEvent.change(screen.getByLabelText(/Nama Singkat Layanan/i), { target: { value: "jira" } });
    fireEvent.change(screen.getByLabelText(/Alamat Server/i), { target: { value: "http://example.com/mcp" } });
    fireEvent.change(screen.getByLabelText(/Alat yang Diizinkan/i), { target: { value: "jira_get" } });
    fireEvent.click(screen.getByRole("button", { name: /Simpan Layanan/i }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(saveSpy).not.toHaveBeenCalled();
  });
});

describe("ConnectorPlugins", () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it("renders read-only coming soon cards and purges legacy localStorage secrets", () => {
    localStorage.setItem("viper:connector-plugins", JSON.stringify({ github: { token: "ghp_secret" } }));
    render(<ConnectorPlugins />);

    expect(localStorage.getItem("viper:connector-plugins")).toBeNull();
    expect(screen.getByRole("region", { name: "Segera hadir" })).toBeTruthy();
    expect(screen.getAllByLabelText(/(Segera Hadir)/).length).toBeGreaterThanOrEqual(6);
  });
});

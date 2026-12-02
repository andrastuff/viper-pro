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
    fireEvent.change(screen.getByLabelText("Nama"), { target: { value: "Catatan" } });
    fireEvent.change(screen.getByLabelText(/URL server MCP/i), { target: { value: "http://127.0.0.1:7001/mcp" } });
    fireEvent.click(screen.getByRole("button", { name: /^Tambah$/ }));

    // Standard connector: only name + URL; tools are discovered, the login kind is detected by core.
    await waitFor(() => expect(saveSpy).toHaveBeenCalledWith({ id: "catatan", url: "http://127.0.0.1:7001/mcp" }));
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

    fireEvent.change(screen.getByLabelText("Nama"), { target: { value: "jira" } });
    fireEvent.change(screen.getByLabelText(/URL server MCP/i), { target: { value: "http://example.com/mcp" } });
    fireEvent.click(screen.getByRole("button", { name: /^Tambah$/ }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(saveSpy).not.toHaveBeenCalled();
  });
});

describe("OAuth MCP server card", () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it("a server that needs a login shows it and offers Hubungkan; signed in it offers Keluar", async () => {
    const cf = { ...makeServer("cf", "https://mcp.cloudflare.com/mcp", 1), allowAll: true, authKind: "oauth" as const, authorizationReady: false };
    vi.spyOn(mcpApi, "status").mockResolvedValue(makeStatus([cf]));
    render(<McpHubPlugin />);
    expect((await screen.findAllByText("Perlu login")).length).toBe(1); // only on its catalog card, not again in the list
    expect(screen.getByText(/Belum ada server lain/)).toBeTruthy();
    expect(screen.getByText(/semua alat/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Hubungkan" }).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole("button", { name: "Alat cf" })).toBeTruthy();
    cleanup();
    vi.spyOn(mcpApi, "status").mockResolvedValue(makeStatus([{ ...cf, authorizationReady: true }]));
    render(<McpHubPlugin />);
    expect(await screen.findByRole("button", { name: "Keluar" })).toBeTruthy();
    expect(screen.getByText("Terhubung")).toBeTruthy();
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
    expect(screen.getAllByLabelText(/(Segera Hadir)/).length).toBe(4);
    expect(screen.queryByLabelText(/GitHub \(Segera Hadir\)/)).toBeNull();
  });
});

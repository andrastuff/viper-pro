import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mcpApi } from "@/lib/plugins/mcp-api";
import { connectorId, connectorProblem, McpConnectDialog, McpToolsDialog } from "./index";

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe("standard MCP connector form", () => {
  it("asks only for a name and a URL, and saves just those", async () => {
    const onSave = vi.fn(async () => true);
    render(<McpConnectDialog open busy={false} onClose={vi.fn()} onSave={onSave} />);
    expect(screen.queryByLabelText(/Alat yang Diizinkan/i)).toBeNull();
    expect(screen.queryByText(/Mode aman/i)).toBeNull();
    fireEvent.change(screen.getByLabelText("Nama"), { target: { value: "Cloudflare" } });
    fireEvent.change(screen.getByLabelText(/URL server MCP/i), { target: { value: "https://mcp.cloudflare.com/mcp" } });
    fireEvent.click(screen.getByRole("button", { name: /Tambah/ }));
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ id: "cloudflare", url: "https://mcp.cloudflare.com/mcp" }));
  });

  it("refuses plain http outside this computer and URLs with credentials or parameters", async () => {
    expect(connectorId("My Jira 2")).toBe("myjira2");
    expect(connectorProblem("x", "http://mcp.example.com/mcp")).toMatch(/HTTPS/);
    expect(connectorProblem("x", "http://127.0.0.1:7001/mcp")).toBeNull();
    expect(connectorProblem("x", "https://u:p@mcp.example.com/mcp")).toMatch(/login/);
    const onSave = vi.fn(async () => true);
    render(<McpConnectDialog open busy={false} onClose={vi.fn()} onSave={onSave} />);
    fireEvent.change(screen.getByLabelText("Nama"), { target: { value: "x" } });
    fireEvent.change(screen.getByLabelText(/URL server MCP/i), { target: { value: "bukan url" } });
    fireEvent.click(screen.getByRole("button", { name: /Tambah/ }));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe("connector tools", () => {
  const tools = [
    { name: "search_docs", readOnly: true, destructive: false, enabled: true, approval: "auto" as const },
    { name: "delete_page", title: "Hapus halaman", readOnly: false, destructive: true, enabled: true, approval: "ask" as const },
  ];

  it("shows each tool with its approval mode and saves the tools switched off", async () => {
    vi.spyOn(mcpApi, "tools").mockResolvedValue({ ok: true, data: { id: "docs", ok: true, tools } });
    const save = vi.spyOn(mcpApi, "setDisabledTools").mockResolvedValue({ ok: true, data: { configPath: "", servers: [] } });
    const onSaved = vi.fn();
    render(<McpToolsDialog serverId="docs" open onClose={vi.fn()} onSaved={onSaved} />);
    expect(await screen.findByText("Jalan langsung")).toBeTruthy();
    expect(screen.getByText(/Minta persetujuan · bisa menghapus/)).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: /Hapus halaman/ }));
    fireEvent.click(screen.getByRole("button", { name: "Simpan" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("docs", ["delete_page"]));
    expect(onSaved).toHaveBeenCalled();
  });

  it("a server that wants a login says so instead of an empty list", async () => {
    vi.spyOn(mcpApi, "tools").mockResolvedValue({ ok: true, data: { id: "cf", ok: false, code: "auth_required", message: "Server meminta login (OAuth).", tools: [] } });
    render(<McpToolsDialog serverId="cf" open onClose={vi.fn()} onSaved={vi.fn()} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/login/);
    expect((screen.getByRole("button", { name: "Simpan" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

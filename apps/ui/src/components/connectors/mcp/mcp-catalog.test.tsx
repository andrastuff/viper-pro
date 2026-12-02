import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mcpApi, type ExternalMcpServerItem, type McpHubStatus } from "@/lib/plugins/mcp-api";
import { MCP_CATALOG, McpConnectorCatalog, sameServer, type ServerHandlers } from "./index";

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const server = (id: string, url: string, extra: Partial<ExternalMcpServerItem> = {}): ExternalMcpServerItem => ({
  id, url, enabled: true, roles: ["owner"], allowAll: true, allowCount: 1, denyCount: 0, readOnlyCount: 1,
  authKind: "oauth", authServices: [], authorizationReady: true, ...extra });
const status = (servers: ExternalMcpServerItem[]): McpHubStatus => ({ configPath: "", servers });
const handlers = (extra: Partial<ServerHandlers> = {}): ServerHandlers => ({ busy: false, onToggle: vi.fn(), onRemove: vi.fn(), onTools: vi.fn(),
  onStatus: vi.fn(), onProblem: vi.fn(), ...extra });

describe("MCP connector catalog", () => {
  it("every entry is an https MCP endpoint; the same server is recognised despite case and trailing slash", () => {
    for (const entry of MCP_CATALOG) expect(new URL(entry.url).protocol, entry.id).toBe("https:");
    expect(new Set(MCP_CATALOG.map((entry) => entry.id)).size).toBe(MCP_CATALOG.length);
    expect(sameServer("https://MCP.Cloudflare.com/mcp/", "https://mcp.cloudflare.com/mcp")).toBe(true);
    expect(sameServer("https://mcp.cloudflare.com/sse", "https://mcp.cloudflare.com/mcp")).toBe(false);
  });

  it("an existing connection (even under another id) shows as connected and is never added again", () => {
    const save = vi.spyOn(mcpApi, "save");
    const onTools = vi.fn();
    render(<McpConnectorCatalog servers={[server("cf", "https://mcp.cloudflare.com/mcp")]} handlers={handlers({ onTools })} onOwnClient={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Hubungkan Cloudflare" })).toBeNull();
    expect(screen.getByText("Terhubung")).toBeTruthy();
    // managed right on its card: sign out, tools, switch off, remove
    expect(screen.getByRole("button", { name: "Keluar" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Hapus layanan cf" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Alat cf" }));
    expect(onTools).toHaveBeenCalledWith("cf");
    expect(screen.getByRole("button", { name: "Hubungkan Notion" })).toBeTruthy();
    expect(save).not.toHaveBeenCalled();
  });

  it("one click saves the known URL and opens the server's login in the popup opened by the click", async () => {
    const popup = { opener: {}, location: { href: "about:blank" }, close: vi.fn() };
    vi.stubGlobal("open", vi.fn(() => popup));
    const saved = status([server("notion", "https://mcp.notion.com/mcp", { authorizationReady: false })]);
    const save = vi.spyOn(mcpApi, "save").mockResolvedValue({ ok: true, data: saved });
    const start = vi.spyOn(mcpApi, "startLogin").mockResolvedValue({ ok: true, data: { authUrl: "https://mcp.notion.com/authorize?x=1" } });
    const onStatus = vi.fn();
    render(<McpConnectorCatalog servers={[]} handlers={handlers({ onStatus })} onOwnClient={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Hubungkan Notion" }));
    await waitFor(() => expect(start).toHaveBeenCalledWith("notion"));
    expect(save).toHaveBeenCalledWith({ id: "notion", url: "https://mcp.notion.com/mcp" });
    expect(window.open).toHaveBeenCalledTimes(1);
    expect(popup.location.href).toBe("https://mcp.notion.com/authorize?x=1");
    expect(popup.opener).toBeNull();
    expect(onStatus).toHaveBeenCalledWith(saved);
  });

  it("a server without login closes the popup; GitHub (own OAuth app) opens the prefilled form instead", async () => {
    const popup = { opener: {}, location: { href: "" }, close: vi.fn() };
    vi.stubGlobal("open", vi.fn(() => popup));
    vi.spyOn(mcpApi, "save").mockResolvedValue({ ok: true, data: status([server("huggingface", "https://huggingface.co/mcp", { authKind: "none" })]) });
    const start = vi.spyOn(mcpApi, "startLogin");
    const onOwnClient = vi.fn();
    render(<McpConnectorCatalog servers={[]} handlers={handlers()} onOwnClient={onOwnClient} />);
    fireEvent.click(screen.getByRole("button", { name: "Hubungkan Hugging Face" }));
    await waitFor(() => expect(popup.close).toHaveBeenCalled());
    expect(start).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Hubungkan GitHub" }));
    expect(onOwnClient).toHaveBeenCalledWith(expect.objectContaining({ id: "github", ownClient: expect.any(Object) }));
  });
});

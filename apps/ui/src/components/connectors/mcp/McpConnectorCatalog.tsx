"use client";

import * as React from "react";
import { Loader2, Palette, Plug } from "lucide-react";
import type { SimpleIcon } from "simple-icons";
import { Button } from "@/components/ui/button";
import { mcpApi, type ExternalMcpServerItem, type McpHubStatus } from "@/lib/plugins/mcp-api";
import { PluginBadge, PluginCard, PluginGroup } from "@/components/plugins/plugin-ui";
import { MCP_CATALOG, sameServer, type McpCatalogEntry } from "./catalog";
import { openLoginPopup, startLogin, useLoginResult } from "./login-flow";
import { McpLoginButton } from "./McpLoginButton";

/** Brand mark from simple-icons; near-black brands use the text colour so they stay visible in dark mode. */
export function BrandMark({ icon }: { readonly icon?: SimpleIcon }) {
  if (!icon) return <Palette />;
  const hex = parseInt(icon.hex, 16);
  const luminance = (0.299 * (hex >> 16) + 0.587 * ((hex >> 8) & 255) + 0.114 * (hex & 255)) / 255;
  return (
    <svg role="img" aria-hidden viewBox="0 0 24 24" fill={luminance < 0.25 ? "currentColor" : `#${icon.hex}`}>
      <path d={icon.path} />
    </svg>
  );
}

/** A free id for the catalog entry (another server may already use the plain one with a different URL). */
function freeId(entry: McpCatalogEntry, servers: readonly ExternalMcpServerItem[]): string {
  const taken = new Set(servers.map((server) => server.id));
  for (let n = 1; n < 10; n += 1) { const id = n === 1 ? entry.id : `${entry.id}${n}`.slice(0, 12); if (!taken.has(id)) return id; }
  return `${entry.id.slice(0, 10)}${Date.now() % 100}`;
}

/** Saves the entry, then starts its login when the server asks for one. "waiting" | "done" | an error message. */
async function addAndLogin(entry: McpCatalogEntry, id: string, popup: Window | null, onStatus: (status: McpHubStatus) => void): Promise<string> {
  const saved = await mcpApi.save({ id, url: entry.url });
  if (!saved.ok) { popup?.close(); return saved.message || `Gagal menambahkan ${entry.name}.`; }
  onStatus(saved.data);
  const server = saved.data.servers.find((item) => item.id === id);
  if (server?.authKind !== "oauth" || server.authorizationReady) { popup?.close(); return "done"; }
  return startLogin(id, popup, onStatus);
}

function statusBadge(server: ExternalMcpServerItem | undefined) {
  if (!server) return undefined;
  if (!server.enabled) return <PluginBadge tone="off">Nonaktif</PluginBadge>;
  return server.authorizationReady ? <PluginBadge tone="on">Terhubung</PluginBadge> : <PluginBadge tone="warn">Perlu login</PluginBadge>;
}

/**
 * One-click connectors: saving the known URL, then (when the server asks for a login) the MCP OAuth popup right away.
 * A server already in the list is recognised by its URL and never added twice. GitHub needs the owner's OAuth app,
 * so its card opens the connect form prefilled instead.
 */
export function McpConnectorCatalog({ servers, onStatus, onProblem, onOwnClient }: {
  readonly servers: readonly ExternalMcpServerItem[]; readonly onStatus: (status: McpHubStatus) => void;
  readonly onProblem: (message: string | null) => void; readonly onOwnClient: (entry: McpCatalogEntry) => void;
}) {
  const [busy, setBusy] = React.useState<string | null>(null);
  const [waiting, setWaiting] = React.useState(false);
  const done = React.useCallback(() => { setWaiting(false); setBusy(null); }, []);
  useLoginResult(waiting, done, onStatus, onProblem);

  const connect = async (entry: McpCatalogEntry) => {
    if (entry.ownClient) { onOwnClient(entry); return; }
    onProblem(null); setBusy(entry.id);
    const outcome = await addAndLogin(entry, freeId(entry, servers), openLoginPopup(), onStatus); // popup opened inside the click
    if (outcome === "waiting") { setWaiting(true); return; }
    if (outcome !== "done") onProblem(outcome);
    setBusy(null);
  };

  return (
    <PluginGroup title="Konektor MCP" description="Sekali klik: Viper menambahkan server resminya lalu membuka halaman login layanan.">
      {MCP_CATALOG.map((entry) => {
        const existing = servers.find((server) => sameServer(server.url, entry.url));
        return (
          <PluginCard key={entry.id} icon={<BrandMark icon={entry.icon} />} name={entry.name} badge={statusBadge(existing)} detail={entry.description}
            action={action(entry, existing, busy, (target) => void connect(target), onStatus, onProblem)} />
        );
      })}
    </PluginGroup>
  );
}

function action(entry: McpCatalogEntry, existing: ExternalMcpServerItem | undefined, busy: string | null, connect: (entry: McpCatalogEntry) => void,
  onStatus: (status: McpHubStatus) => void, onProblem: (message: string | null) => void) {
  if (existing?.authKind === "oauth" && !existing.authorizationReady) {
    return <McpLoginButton serverId={existing.id} connected={false} onStatus={onStatus} onProblem={onProblem} />;
  }
  if (existing) return null; // connected: managed in the server list below
  return (
    <Button type="button" size="sm" variant="outline" disabled={busy !== null} onClick={() => connect(entry)} aria-label={`Hubungkan ${entry.name}`}>
      {busy === entry.id ? <Loader2 className="size-3.5 animate-spin" /> : <Plug className="size-3.5" />}Hubungkan
    </Button>
  );
}

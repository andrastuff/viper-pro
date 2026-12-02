"use client";

import * as React from "react";
import { Trash2, Wrench } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ExternalMcpServerItem, McpHubStatus } from "@/lib/plugins/mcp-api";
import { McpLoginButton } from "./McpLoginButton";

/** What the owner can do with a configured MCP server; used on catalog cards and in the custom server list alike. */
export interface ServerHandlers {
  readonly busy: boolean;
  readonly onToggle: (id: string, enabled: boolean) => void;
  readonly onRemove: (id: string) => void;
  readonly onTools: (id: string) => void;
  readonly onStatus: (status: McpHubStatus) => void;
  readonly onProblem: (message: string | null) => void;
}

/** "semua alat" for a standard connector (every tool the server lists), else the explicit count. */
export function toolsLabel(server: ExternalMcpServerItem): string {
  if (!server.allowAll) return `${server.allowCount} alat`;
  return server.denyCount > 0 ? `semua alat kecuali ${server.denyCount}` : "semua alat";
}

export function ServerActions({ server, handlers }: { readonly server: ExternalMcpServerItem; readonly handlers: ServerHandlers }) {
  const { busy, onToggle, onRemove, onTools, onStatus, onProblem } = handlers;
  return (
    <>
      {server.authKind === "oauth"
        ? <McpLoginButton serverId={server.id} connected={server.authorizationReady} onStatus={onStatus} onProblem={onProblem} /> : null}
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onTools(server.id)} aria-label={`Alat ${server.id}`}>
        <Wrench className="size-3.5" />Alat
      </Button>
      <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => onToggle(server.id, !server.enabled)}>
        {server.enabled ? "Matikan" : "Aktifkan"}
      </Button>
      <Button type="button" size="icon" variant="ghost" disabled={busy} onClick={() => onRemove(server.id)}
        aria-label={`Hapus layanan ${server.id}`} title={`Hapus ${server.id}`} className="size-8 text-muted-foreground hover:text-destructive">
        <Trash2 className="size-3.5" />
      </Button>
    </>
  );
}

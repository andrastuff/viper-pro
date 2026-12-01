"use client";

import * as React from "react";
import { LogIn, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dangerGhostClass } from "@/components/ui/form";
import { mcpApi, type McpHubStatus } from "@/lib/plugins/mcp-api";

const CHANNEL = "viper-mcp-oauth";

/**
 * Login for an MCP server that uses standard MCP OAuth: opens the server's login page in a popup (opened synchronously
 * on click so it is not blocked, then pointed at the authorization URL), waits for the callback page's message and
 * reloads the status. Signed in: a quiet "Keluar" that drops the tokens.
 */
export function McpLoginButton({ serverId, connected, onStatus, onProblem }: {
  readonly serverId: string; readonly connected: boolean;
  readonly onStatus: (status: McpHubStatus) => void; readonly onProblem: (message: string | null) => void;
}) {
  const [waiting, setWaiting] = React.useState(false);
  React.useEffect(() => {
    if (!waiting || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(CHANNEL);
    channel.onmessage = (event: MessageEvent<{ ok?: boolean; message?: string }>) => {
      setWaiting(false);
      onProblem(event.data?.ok ? null : event.data?.message ?? "Login gagal.");
      void mcpApi.status().then((result) => { if (result.ok) onStatus(result.data); });
    };
    return () => channel.close();
  }, [waiting, onStatus, onProblem]);

  const login = async () => {
    onProblem(null);
    const popup = window.open("about:blank", CHANNEL, "popup,width=520,height=720");
    const result = await mcpApi.startLogin(serverId);
    if (!result.ok) { popup?.close(); onProblem(result.message || "Login gagal dimulai."); return; }
    if (result.data.authorized) { popup?.close(); if (result.data.status) onStatus(result.data.status); return; }
    if (!result.data.authUrl) { popup?.close(); onProblem("Server tidak memberi halaman login."); return; }
    // The login page is a third party: cut its link back to this tab before navigating (no reverse tabnabbing).
    if (popup) { popup.opener = null; popup.location.href = result.data.authUrl; setWaiting(true); }
    else window.location.assign(result.data.authUrl); // popup blocked: continue in this tab, the callback returns to the chat
  };
  const logout = async () => {
    const result = await mcpApi.disconnectLogin(serverId);
    if (result.ok) onStatus(result.data); else onProblem(result.message || "Gagal keluar.");
  };

  if (connected) return <Button type="button" variant="ghost" size="sm" className={dangerGhostClass} onClick={() => void logout()}>Keluar</Button>;
  return (
    <Button type="button" size="sm" onClick={() => void login()} disabled={waiting}>
      {waiting ? <Loader2 className="size-3.5 animate-spin" /> : <LogIn className="size-3.5" />}{waiting ? "Menunggu login…" : "Hubungkan"}
    </Button>
  );
}

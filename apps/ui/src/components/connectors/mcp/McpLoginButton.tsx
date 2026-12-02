"use client";

import * as React from "react";
import { LogIn, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { dangerGhostClass } from "@/components/ui/form";
import { mcpApi, type McpHubStatus } from "@/lib/plugins/mcp-api";
import { openLoginPopup, startLogin, useLoginResult } from "./login-flow";

/**
 * Login for an MCP server that uses standard MCP OAuth: opens the server's login page in a popup, waits for the
 * callback page's message and reloads the status. Signed in: a quiet "Keluar" that drops the tokens.
 */
export function McpLoginButton({ serverId, connected, onStatus, onProblem }: {
  readonly serverId: string; readonly connected: boolean;
  readonly onStatus: (status: McpHubStatus) => void; readonly onProblem: (message: string | null) => void;
}) {
  const [waiting, setWaiting] = React.useState(false);
  const done = React.useCallback(() => setWaiting(false), []);
  useLoginResult(waiting, done, onStatus, onProblem);

  const login = async () => {
    onProblem(null);
    const outcome = await startLogin(serverId, openLoginPopup(), onStatus);
    if (outcome === "waiting") setWaiting(true);
    else if (outcome !== "done") onProblem(outcome);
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

"use client";

import * as React from "react";
import { mcpApi, type McpHubStatus } from "@/lib/plugins/mcp-api";

export const LOGIN_CHANNEL = "viper-mcp-oauth";

/** Opened synchronously inside the click handler, so the browser does not block it; pointed at the login page later. */
export function openLoginPopup(): Window | null {
  return window.open("about:blank", LOGIN_CHANNEL, "popup,width=520,height=720");
}

/**
 * Starts the MCP OAuth login of a saved server in `popup` (or this tab when the popup was blocked). Resolves to
 * "waiting" (the callback page will report), "done" (already signed in) or an error message.
 */
export async function startLogin(serverId: string, popup: Window | null, onStatus: (status: McpHubStatus) => void): Promise<"waiting" | "done" | string> {
  const result = await mcpApi.startLogin(serverId);
  if (!result.ok) { popup?.close(); return result.message || "Login gagal dimulai."; }
  if (result.data.authorized) { popup?.close(); if (result.data.status) onStatus(result.data.status); return "done"; }
  if (!result.data.authUrl) { popup?.close(); return "Server tidak memberi halaman login."; }
  // The login page is a third party: cut its link back to this tab before navigating (no reverse tabnabbing).
  if (popup) { popup.opener = null; popup.location.href = result.data.authUrl; return "waiting"; }
  window.location.assign(result.data.authUrl); // popup blocked: continue in this tab; the callback returns to the chat
  return "waiting";
}

/** While `waiting`, listens for the callback page and reloads the status; reports a failed login. */
export function useLoginResult(waiting: boolean, done: () => void, onStatus: (status: McpHubStatus) => void, onProblem: (message: string | null) => void) {
  React.useEffect(() => {
    if (!waiting || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(LOGIN_CHANNEL);
    channel.onmessage = (event: MessageEvent<{ ok?: boolean; message?: string }>) => {
      done();
      onProblem(event.data?.ok ? null : event.data?.message ?? "Login gagal.");
      void mcpApi.status().then((result) => { if (result.ok) onStatus(result.data); });
    };
    return () => channel.close();
  }, [waiting, done, onStatus, onProblem]);
}

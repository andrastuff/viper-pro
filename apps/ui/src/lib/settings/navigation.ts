"use client";

export type SettingsTab =
  | "profile"
  | "security"
  | "tokens"
  | "plugins"
  | "general"
  | "model"
  | "agents"
  | "data"
  | "memory";

export const OPEN_SETTINGS_EVENT = "viper:open-settings";

export function openSettingsTab(tab?: SettingsTab, agentId?: string): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(OPEN_SETTINGS_EVENT, { detail: { tab, agentId } }));
  }
}

/** Follow the link from Telegram's status card once the chat has installed its settings listener. */
export function openLinkedSettings(): void {
  const url = new URL(window.location.href);
  if (url.searchParams.get("settings") !== "general") return;
  url.searchParams.delete("settings");
  window.history.replaceState(window.history.state, "", url);
  window.setTimeout(() => openSettingsTab("general"), 0);
}
